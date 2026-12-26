import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { ThingWithCert } from '../src';

// The thing and certificate resource must never get new properties,
// because an update of it cannot return the private key again.
const expectCertResourceUnchanged = (template: Template) => {
  const resources = template.findResources('AWS::CloudFormation::CustomResource');
  const certResource = Object.values(resources).find((r: any) => r.Properties.Action === undefined) as any;
  expect(Object.keys(certResource.Properties).sort()).toEqual(['ServiceToken', 'ThingName']);
};

describe('policyDocument', () => {
  const synth = (policyDocument?: iam.PolicyDocument) => {
    const stack = new Stack(new App(), 'Stack');
    new ThingWithCert(stack, 'Thing', { thingName: 't', policyDocument });
    return Template.fromStack(stack);
  };

  test('without policyDocument, only the default policy made by the handler is used', () => {
    const template = synth();
    template.resourceCountIs('AWS::IoT::Policy', 0);
    template.resourceCountIs('AWS::IoT::PolicyPrincipalAttachment', 0);
    template.resourceCountIs('AWS::CloudFormation::CustomResource', 1);
  });

  test('with policyDocument, the policy is attached and the default policy is removed by a separate resource', () => {
    const template = synth(new iam.PolicyDocument({
      statements: [new iam.PolicyStatement({ actions: ['iot:Connect'], resources: ['*'] })],
    }));
    template.hasResourceProperties('AWS::IoT::Policy', {
      PolicyDocument: { Statement: [{ Action: 'iot:Connect', Effect: 'Allow', Resource: '*' }] },
    });
    template.resourceCountIs('AWS::IoT::PolicyPrincipalAttachment', 1);
    template.hasResourceProperties('AWS::CloudFormation::CustomResource', {
      Action: 'RemoveDefaultPolicy',
      ThingName: 't',
    });
    expectCertResourceUnchanged(template);
  });
});

describe('saveFileBucket', () => {
  test('writes the files with a custom resource that the function serves directly', () => {
    const stack = new Stack(new App(), 'Stack');
    const bucket = new s3.Bucket(stack, 'Bucket');
    new ThingWithCert(stack, 'Thing', { thingName: 't', saveFileBucket: bucket });
    const template = Template.fromStack(stack);

    template.resourceCountIs('Custom::CDKBucketDeployment', 0);
    template.hasResourceProperties('AWS::CloudFormation::CustomResource', {
      Action: 'SaveFiles',
      ServiceTimeout: 300,
      CertKey: 't/t.cert.pem',
      PrivKeyKey: 't/t.private.key',
      ServiceToken: { 'Fn::GetAtt': [stack.getLogicalId(stack.node.findChild('Thing').node.findChild('LambdaFunction').node.defaultChild as any), 'Arn'] },
    });
    expectCertResourceUnchanged(template);
  });

  test('two things can save to the same bucket', () => {
    const stack = new Stack(new App(), 'Stack');
    const bucket = new s3.Bucket(stack, 'Bucket');
    new ThingWithCert(stack, 'Thing1', { thingName: 't1', saveFileBucket: bucket });
    new ThingWithCert(stack, 'Thing2', { thingName: 't2', saveFileBucket: bucket });
    const template = Template.fromStack(stack);
    expect(Object.keys(template.findResources('AWS::CloudFormation::CustomResource', { Properties: { Action: 'SaveFiles' } }))).toHaveLength(2);
  });
});
