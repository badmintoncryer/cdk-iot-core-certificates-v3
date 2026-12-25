import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { ThingWithCert } from '../src';

test('saveFileBucket writes the files with a custom resource that the function serves directly', () => {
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

  // The thing and certificate resource itself gets no new properties.
  const resources = template.findResources('AWS::CloudFormation::CustomResource');
  const certResource = Object.values(resources).find((r: any) => r.Properties.Action === undefined) as any;
  expect(Object.keys(certResource.Properties).sort()).toEqual(['ServiceToken', 'ThingName']);
});

test('two things can save to the same bucket', () => {
  const stack = new Stack(new App(), 'Stack');
  const bucket = new s3.Bucket(stack, 'Bucket');
  new ThingWithCert(stack, 'Thing1', { thingName: 't1', saveFileBucket: bucket });
  new ThingWithCert(stack, 'Thing2', { thingName: 't2', saveFileBucket: bucket });
  const template = Template.fromStack(stack);
  expect(Object.keys(template.findResources('AWS::CloudFormation::CustomResource', { Properties: { Action: 'SaveFiles' } }))).toHaveLength(2);
});
