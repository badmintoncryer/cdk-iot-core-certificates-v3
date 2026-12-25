import { CloudFormationCustomResourceEvent } from 'aws-lambda';
import { saveFiles } from '../lambda/save-files';

const props = {
  ServiceToken: 'arn:function',
  Action: 'SaveFiles',
  BucketName: 'bucket',
  CertKey: 't/t.cert.pem',
  PrivKeyKey: 't/t.private.key',
  CertPem: 'pem',
  PrivKey: 'key',
};
const base = {
  ServiceToken: 'arn:function',
  ResponseURL: 'https://example.com/response',
  StackId: 'stack',
  RequestId: 'request',
  LogicalResourceId: 'SaveFiles',
  ResourceType: 'AWS::CloudFormation::CustomResource',
  ResourceProperties: props,
};

const deps = () => ({
  putObject: jest.fn().mockResolvedValue(undefined),
  sendResponse: jest.fn().mockResolvedValue(undefined),
});

const sent = (d: ReturnType<typeof deps>) => JSON.parse(d.sendResponse.mock.calls[0][1]);

beforeEach(() => {
  jest.spyOn(console, 'info').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

test('create writes both files and reports success', async () => {
  const d = deps();
  await saveFiles({ ...base, RequestType: 'Create' } as CloudFormationCustomResourceEvent, d);
  expect(d.putObject).toHaveBeenCalledWith('bucket', 't/t.cert.pem', 'pem');
  expect(d.putObject).toHaveBeenCalledWith('bucket', 't/t.private.key', 'key');
  expect(d.sendResponse.mock.calls[0][0]).toBe('https://example.com/response');
  expect(sent(d)).toMatchObject({ Status: 'SUCCESS', PhysicalResourceId: 'SaveFiles-request', RequestId: 'request' });
});

test('delete keeps the files', async () => {
  const d = deps();
  await saveFiles({ ...base, RequestType: 'Delete', PhysicalResourceId: 'SaveFiles-old' } as CloudFormationCustomResourceEvent, d);
  expect(d.putObject).not.toHaveBeenCalled();
  expect(sent(d)).toMatchObject({ Status: 'SUCCESS', PhysicalResourceId: 'SaveFiles-old' });
});

test('a failed write is reported as FAILED without the file contents', async () => {
  const d = deps();
  d.putObject.mockRejectedValue(Object.assign(new Error('Access Denied'), { name: 'AccessDenied' }));
  await saveFiles({ ...base, RequestType: 'Create' } as CloudFormationCustomResourceEvent, d);
  const body = sent(d);
  expect(body.Status).toBe('FAILED');
  expect(body.Reason).toContain('Access Denied');
  expect(JSON.stringify(body)).not.toContain('key"');
  expect(d.sendResponse.mock.calls[0][1]).not.toContain('pem');
});

test('nothing logged contains the private key', async () => {
  const d = deps();
  await saveFiles({ ...base, RequestType: 'Create' } as CloudFormationCustomResourceEvent, d);
  const logged = JSON.stringify([(console.info as jest.Mock).mock.calls, (console.error as jest.Mock).mock.calls]);
  expect(logged).not.toContain('"key"');
  expect(logged).not.toContain('pem"');
});
