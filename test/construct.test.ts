import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import * as iam from 'aws-cdk-lib/aws-iam';
import { ThingWithCert } from '../src';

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
  // The thing and certificate resource itself gets no new properties.
  const resources = template.findResources('AWS::CloudFormation::CustomResource');
  const certResource = Object.values(resources).find((r: any) => r.Properties.Action === undefined) as any;
  expect(Object.keys(certResource.Properties).sort()).toEqual(['ServiceToken', 'ThingName']);
});
