import { IntegTest } from '@aws-cdk/integ-tests-alpha';
import { App, CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { ThingWithCert } from '../src';

const app = new App();
const stack = new Stack(app, 'ThingWithCertIntegTestStack');

const saveFileBucket = new s3.Bucket(stack, 'SaveFileBucket', {
  removalPolicy: RemovalPolicy.DESTROY,
  autoDeleteObjects: true,
});

const thingName = 'testThing';

const thingWithCert = new ThingWithCert(stack, 'ThingWithCert', {
  thingName,
  saveToParamStore: true,
  paramPrefix: 'test',
  saveFileBucket,
});

// A thing whose certificate gets a policy scoped to its own client ID and topics.
const thingNameVariable = '${iot:Connection.Thing.ThingName}';
new ThingWithCert(stack, 'ThingWithPolicy', {
  thingName: 'testThingWithPolicy',
  policyDocument: new iam.PolicyDocument({
    statements: [
      new iam.PolicyStatement({
        actions: ['iot:Connect'],
        resources: [stack.formatArn({ service: 'iot', resource: 'client', resourceName: thingNameVariable })],
      }),
      new iam.PolicyStatement({
        actions: ['iot:Publish', 'iot:Receive'],
        resources: [stack.formatArn({ service: 'iot', resource: 'topic', resourceName: `things/${thingNameVariable}/*` })],
      }),
      new iam.PolicyStatement({
        actions: ['iot:Subscribe'],
        resources: [stack.formatArn({ service: 'iot', resource: 'topicfilter', resourceName: `things/${thingNameVariable}/*` })],
      }),
    ],
  }),
});

new CfnOutput(stack, 'ThingArn', {
  value: thingWithCert.thingArn,
});

new CfnOutput(stack, 'CertId', {
  value: thingWithCert.certId,
});

const integ = new IntegTest(app, 'IntegTest', {
  testCases: [stack],
});

integ.assertions
  .awsApiCall('S3', 'getObject', {
    Bucket: saveFileBucket.bucketName,
    Key: `${thingName}/${thingName}.cert.pem`,
  })
  .waitForAssertions({
    totalTimeout: Duration.minutes(5),
  });

integ.assertions
  .awsApiCall('S3', 'getObject', {
    Bucket: saveFileBucket.bucketName,
    Key: `${thingName}/${thingName}.private.key`,
  })
  .waitForAssertions({
    totalTimeout: Duration.minutes(5),
  });
