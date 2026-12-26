import { join } from 'node:path';
import { Duration, ResourceProps, Stack } from 'aws-cdk-lib';
import * as cfn from 'aws-cdk-lib/aws-cloudformation';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as iot from 'aws-cdk-lib/aws-iot';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Provider } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

/**
 * Properties of ThingWithCert construct
 */
export interface ThingWithCertProps extends ResourceProps {
  /**
   * The name of the thing
   */
  readonly thingName: string;

  /**
   * Whether to save the certificate and private key to AWS Systems Manager Parameter Store
   */
  readonly saveToParamStore?: boolean;

  /**
   * The prefix for the parameter store path
   */
  readonly paramPrefix?: string;

  /**
   * The bucket to save the certificate and private key files
   *
   * @default - do not save the files
   */
  readonly saveFileBucket?: s3.IBucket;

  /**
   * The AWS IoT policy to attach to the certificate.
   *
   * When set, it replaces the default policy, and the policy can be changed later
   * without replacing the certificate. Removing it attaches the default policy again.
   *
   * @default - a policy that allows `iot:Connect`, `iot:Publish`, `iot:Subscribe`, `iot:Receive`
   * and thing shadow operations on all resources
   */
  readonly policyDocument?: iam.PolicyDocument;
}

/**
 * A CDK Construct for creating an AWS IoT Core thing with a certificate
 */
export class ThingWithCert extends Construct {

  /**
   * The ARN of the thing
   */
  public readonly thingArn: string;

  /**
   * The ID of the certificate
   */
  public readonly certId: string;

  /**
   * The certificate PEM
   */
  public readonly certPem: string;

  /**
   * The private key
   */
  public readonly privKey: string;

  constructor(scope: Construct, id: string, props: ThingWithCertProps) {
    super(scope, id);

    const { thingName, saveToParamStore, paramPrefix, saveFileBucket, policyDocument } = props;

    const role = new iam.Role(this, 'LambdaExecutionRole', {
      assumedBy: new iam.CompositePrincipal(new iam.ServicePrincipal('lambda.amazonaws.com')),
    });

    role.addToPolicy(
      new iam.PolicyStatement({
        resources: ['arn:aws:logs:*:*:*'],
        actions: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'],
      }),
    );

    role.addToPolicy(
      new iam.PolicyStatement({
        resources: ['*'],
        actions: [
          'iot:CreateThing',
          'iot:DeleteThing',
          'iot:ListThingPrincipals',
          'iot:AttachThingPrincipal',
          'iot:DetachThingPrincipal',
          'iot:CreateKeysAndCertificate',
          'iot:UpdateCertificate',
          'iot:DeleteCertificate',
          'iot:CreatePolicy',
          'iot:DeletePolicy',
          'iot:AttachPrincipalPolicy',
          'iot:DetachPrincipalPolicy',
        ],
      }),
    );

    const onEventHandler = new lambda.Function(this, 'LambdaFunction', {
      runtime: new lambda.Runtime('nodejs24.x', lambda.RuntimeFamily.NODEJS),
      code: lambda.Code.fromAsset(join(__dirname, '../lambda/build')),
      handler: 'index.handler',
      timeout: Duration.seconds(30),
      role,
      logRetention: logs.RetentionDays.ONE_DAY,
    });

    const { serviceToken } = new Provider(this, 'lambdaProvider', {
      onEventHandler,
      // Older aws-cdk-lib versions log the raw handler response, which includes the private key.
      // Keep those logs short-lived; this also expires logs written by earlier versions of this construct.
      logRetention: logs.RetentionDays.ONE_DAY,
    });

    const lambdaCustomResource = new cfn.CfnCustomResource(this, 'lambdaCustomResource', {
      serviceToken,
    });

    lambdaCustomResource.addPropertyOverride('ThingName', thingName);

    const paramStorePath = getParamStorePath(thingName, paramPrefix);

    if (saveToParamStore) {
      new ssm.CfnParameter(this, 'paramStoreCertPem', {
        type: 'String',
        value: lambdaCustomResource.getAtt('certPem').toString(),
        name: `${paramStorePath}/certPem`,
      });

      new ssm.CfnParameter(this, 'paramStorePrivKey', {
        type: 'String',
        value: lambdaCustomResource.getAtt('privKey').toString(),
        name: `${paramStorePath}/privKey`,
      });
    }

    this.thingArn = lambdaCustomResource.getAtt('thingArn').toString();
    this.certId = lambdaCustomResource.getAtt('certId').toString();
    this.certPem = lambdaCustomResource.getAtt('certPem').toString();
    this.privKey = lambdaCustomResource.getAtt('privKey').toString();

    if (policyDocument) {
      const certificateArn = Stack.of(this).formatArn({
        service: 'iot',
        resource: 'cert',
        resourceName: this.certId,
      });

      const devicePolicy = new iot.CfnPolicy(this, 'DevicePolicy', {
        policyDocument,
      });

      const devicePolicyAttachment = new iot.CfnPolicyPrincipalAttachment(this, 'DevicePolicyAttachment', {
        policyName: devicePolicy.ref,
        principal: certificateArn,
      });

      // A separate resource removes the default policy, so the thing and certificate resource is not updated.
      const removeDefaultPolicy = new cfn.CfnCustomResource(this, 'RemoveDefaultPolicy', {
        serviceToken,
      });
      removeDefaultPolicy.addPropertyOverride('Action', 'RemoveDefaultPolicy');
      removeDefaultPolicy.addPropertyOverride('ThingName', thingName);
      removeDefaultPolicy.addPropertyOverride('CertificateArn', certificateArn);
      // Attach the new policy before removing the default one, so the device is never left without a policy.
      removeDefaultPolicy.node.addDependency(devicePolicyAttachment);
    }

    if (saveFileBucket) {
      const grant = saveFileBucket.grantPut(role, `${thingName}/*`);

      // CloudFormation invokes the function directly instead of through the provider framework,
      // because the framework logs the request properties, which hold the private key.
      const saveFiles = new cfn.CfnCustomResource(this, 'SaveFiles', {
        serviceToken: onEventHandler.functionArn,
      });
      // Fail fast instead of waiting an hour if the function ever cannot answer,
      // for example after a downgrade to a version that does not know this resource.
      saveFiles.addPropertyOverride('ServiceTimeout', 300);
      saveFiles.addPropertyOverride('Action', 'SaveFiles');
      saveFiles.addPropertyOverride('BucketName', saveFileBucket.bucketName);
      saveFiles.addPropertyOverride('CertKey', `${thingName}/${thingName}.cert.pem`);
      saveFiles.addPropertyOverride('PrivKeyKey', `${thingName}/${thingName}.private.key`);
      saveFiles.addPropertyOverride('CertPem', this.certPem);
      saveFiles.addPropertyOverride('PrivKey', this.privKey);
      grant.applyBefore(saveFiles);
    }
  }
}

export const getParamStorePath = (thingName: string, paramPrefix?: string) => {
  if (thingName.charAt(0) === '/') {
    throw new Error("thingName cannot start with '/'");
  }

  if (paramPrefix && paramPrefix.charAt(0) === '/') {
    throw new Error("paramPrefix cannot start with '/'");
  }

  return paramPrefix ? `/${paramPrefix}/${thingName}` : `/${thingName}`;
};
