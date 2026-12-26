const create = jest.fn();
const del = jest.fn();
const removeDefaultPolicy = jest.fn();
const restoreDefaultPolicy = jest.fn();
jest.mock('../lambda/adapters/thing', () => ({
  thingAdaptor: () => ({ create, delete: del, removeDefaultPolicy, restoreDefaultPolicy }),
}));

import { CloudFormationCustomResourceEvent } from 'aws-lambda';
import { handler } from '../lambda/index';

const base = {
  ServiceToken: 'token',
  ResponseURL: 'https://example.com',
  StackId: 'stack',
  RequestId: 'request',
  LogicalResourceId: 'Thing',
  ResourceType: 'AWS::CloudFormation::CustomResource',
};

beforeEach(() => {
  jest.spyOn(console, 'info').mockImplementation(() => {});
  create.mockResolvedValue({ thingArn: 'arn:thing/t', certId: 'cid', certPem: 'pem', privKey: 'key' });
  del.mockResolvedValue(undefined);
  removeDefaultPolicy.mockResolvedValue(undefined);
  restoreDefaultPolicy.mockResolvedValue(undefined);
  jest.clearAllMocks();
});

test('create returns the values with NoEcho so the private key is redacted', async () => {
  const event = { ...base, RequestType: 'Create', ResourceProperties: { ServiceToken: 'token', ThingName: 't' } };
  await expect(handler(event as CloudFormationCustomResourceEvent)).resolves.toEqual({
    PhysicalResourceId: 'arn:thing/t',
    Data: { thingArn: 'arn:thing/t', certId: 'cid', certPem: 'pem', privKey: 'key' },
    NoEcho: true,
  });
});

test('renaming the thing creates a new one with NoEcho', async () => {
  const event = {
    ...base,
    RequestType: 'Update',
    PhysicalResourceId: 'arn:thing/old',
    ResourceProperties: { ServiceToken: 'token', ThingName: 't' },
    OldResourceProperties: { ServiceToken: 'token', ThingName: 'old' },
  };
  await expect(handler(event as CloudFormationCustomResourceEvent)).resolves.toMatchObject({
    PhysicalResourceId: 'arn:thing/t',
    NoEcho: true,
  });
});

test('update without a rename keeps the resource', async () => {
  const event = {
    ...base,
    RequestType: 'Update',
    PhysicalResourceId: 'arn:thing/t',
    ResourceProperties: { ServiceToken: 'token', ThingName: 't' },
    OldResourceProperties: { ServiceToken: 'token', ThingName: 't' },
  };
  await expect(handler(event as CloudFormationCustomResourceEvent)).resolves.toEqual({ PhysicalResourceId: 'arn:thing/t' });
  expect(create).not.toHaveBeenCalled();
});

test('errors are thrown so CloudFormation sees the failure', async () => {
  create.mockRejectedValue(new Error('boom'));
  const event = { ...base, RequestType: 'Create', ResourceProperties: { ServiceToken: 'token', ThingName: 't' } };
  await expect(handler(event as CloudFormationCustomResourceEvent)).rejects.toThrow('boom');
});

describe('RemoveDefaultPolicy resource', () => {
  const props = { ServiceToken: 'token', Action: 'RemoveDefaultPolicy', ThingName: 't', CertificateArn: 'arn:cert/cid' };

  test('create removes the default policy', async () => {
    const event = { ...base, RequestType: 'Create', ResourceProperties: props };
    const res = await handler(event as CloudFormationCustomResourceEvent);
    expect(removeDefaultPolicy).toHaveBeenCalledWith('t', 'arn:cert/cid');
    expect(create).not.toHaveBeenCalled();
    expect(res).toEqual({ PhysicalResourceId: 'Thing-request' });
  });

  test('update keeps the physical ID and removes the default policy of the new thing', async () => {
    const event = {
      ...base,
      RequestType: 'Update',
      PhysicalResourceId: 'Thing-old',
      ResourceProperties: { ...props, ThingName: 'n', CertificateArn: 'arn:cert/new' },
      OldResourceProperties: props,
    };
    await expect(handler(event as CloudFormationCustomResourceEvent)).resolves.toEqual({ PhysicalResourceId: 'Thing-old' });
    expect(removeDefaultPolicy).toHaveBeenCalledWith('n', 'arn:cert/new');
  });

  test('delete restores the default policy', async () => {
    const event = { ...base, RequestType: 'Delete', PhysicalResourceId: 'Thing-old', ResourceProperties: props };
    await handler(event as CloudFormationCustomResourceEvent);
    expect(restoreDefaultPolicy).toHaveBeenCalledWith('t', 'arn:cert/cid');
    expect(del).not.toHaveBeenCalled();
  });
});
