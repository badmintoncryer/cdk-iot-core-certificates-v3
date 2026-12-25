import { thingAdaptor } from '../lambda/adapters/thing';
import { IotPort } from '../lambda/ports/iot';

const notFound = () => Object.assign(new Error('not found'), { name: 'ResourceNotFoundException' });

const mockIot = (overrides: Partial<IotPort> = {}): jest.Mocked<IotPort> => ({
  createThing: jest.fn().mockResolvedValue({ thingArn: 'arn:aws:iot:us-east-1:123456789012:thing/t' }),
  createKeysAndCertificates: jest.fn().mockResolvedValue({
    certificateId: 'cid',
    certificateArn: 'arn:aws:iot:us-east-1:123456789012:cert/cid',
    certificatePem: 'pem',
    keyPair: { PrivateKey: 'key' },
  }),
  createPolicy: jest.fn().mockResolvedValue({ policyArn: 'arn:aws:iot:us-east-1:123456789012:policy/t' }),
  attachPrincipalPolicy: jest.fn().mockResolvedValue(undefined),
  attachThingPrincipal: jest.fn().mockResolvedValue({}),
  listThingPrincipals: jest.fn().mockResolvedValue({ principals: [] }),
  detachPrincipalPolicy: jest.fn().mockResolvedValue(undefined),
  detachThingPrincipal: jest.fn().mockResolvedValue({}),
  updateCertificateToInactive: jest.fn().mockResolvedValue(undefined),
  deleteCertificate: jest.fn().mockResolvedValue(undefined),
  deletePolicy: jest.fn().mockResolvedValue(undefined),
  deleteThing: jest.fn().mockResolvedValue(undefined),
  ...overrides,
} as jest.Mocked<IotPort>);

beforeAll(() => {
  jest.spyOn(console, 'info').mockImplementation(() => {});
});

describe('thingAdaptor.create', () => {
  test('returns the thing and certificate', async () => {
    const iot = mockIot();
    await expect(thingAdaptor(iot).create('t')).resolves.toEqual({
      certId: 'cid',
      certPem: 'pem',
      privKey: 'key',
      thingArn: 'arn:aws:iot:us-east-1:123456789012:thing/t',
    });
    expect(iot.attachPrincipalPolicy).toHaveBeenCalledWith({
      policyName: 't',
      principal: 'arn:aws:iot:us-east-1:123456789012:cert/cid',
    });
  });

  test('propagates errors', async () => {
    const iot = mockIot({ createPolicy: jest.fn().mockRejectedValue(new Error('already exists')) });
    await expect(thingAdaptor(iot).create('t')).rejects.toThrow('already exists');
  });
});

describe('thingAdaptor.delete', () => {
  test('deletes the thing once after all certificates', async () => {
    const iot = mockIot({
      listThingPrincipals: jest.fn().mockResolvedValue({
        principals: ['arn:aws:iot:us-east-1:123456789012:cert/a', 'arn:aws:iot:us-east-1:123456789012:cert/b'],
      }),
    });
    await thingAdaptor(iot).delete('t');
    expect(iot.deleteCertificate).toHaveBeenCalledTimes(2);
    expect(iot.deleteThing).toHaveBeenCalledTimes(1);
    expect(iot.deletePolicy).toHaveBeenCalledWith('t');
  });

  test('deletes a thing that has no certificates', async () => {
    const iot = mockIot();
    await thingAdaptor(iot).delete('t');
    expect(iot.deleteThing).toHaveBeenCalledWith('t');
    expect(iot.deletePolicy).toHaveBeenCalledWith('t');
  });

  test('succeeds when the resources are already gone', async () => {
    const iot = mockIot({
      listThingPrincipals: jest.fn().mockRejectedValue(notFound()),
      deleteThing: jest.fn().mockRejectedValue(notFound()),
      deletePolicy: jest.fn().mockRejectedValue(notFound()),
    });
    await expect(thingAdaptor(iot).delete('t')).resolves.toBeUndefined();
  });

  test('propagates other errors', async () => {
    const iot = mockIot({ deletePolicy: jest.fn().mockRejectedValue(new Error('policy in use')) });
    await expect(thingAdaptor(iot).delete('t')).rejects.toThrow('policy in use');
  });
});

describe('default policy replacement', () => {
  const certArn = 'arn:aws:iot:us-east-1:123456789012:cert/cid';

  test('removeDefaultPolicy detaches and deletes the default policy', async () => {
    const iot = mockIot();
    await thingAdaptor(iot).removeDefaultPolicy('t', certArn);
    expect(iot.detachPrincipalPolicy).toHaveBeenCalledWith({ policyName: 't', principal: certArn });
    expect(iot.deletePolicy).toHaveBeenCalledWith('t');
  });

  test('removeDefaultPolicy succeeds when the policy is already gone', async () => {
    const iot = mockIot({
      detachPrincipalPolicy: jest.fn().mockRejectedValue(notFound()),
      deletePolicy: jest.fn().mockRejectedValue(notFound()),
    });
    await expect(thingAdaptor(iot).removeDefaultPolicy('t', certArn)).resolves.toBeUndefined();
  });

  test('restoreDefaultPolicy creates and attaches the default policy', async () => {
    const iot = mockIot();
    await thingAdaptor(iot).restoreDefaultPolicy('t', certArn);
    expect(iot.createPolicy).toHaveBeenCalledWith('t');
    expect(iot.attachPrincipalPolicy).toHaveBeenCalledWith({ policyName: 't', principal: certArn });
  });

  test('restoreDefaultPolicy tolerates an existing policy and a deleted certificate', async () => {
    const iot = mockIot({
      createPolicy: jest.fn().mockRejectedValue(Object.assign(new Error('exists'), { name: 'ResourceAlreadyExistsException' })),
      attachPrincipalPolicy: jest.fn().mockRejectedValue(notFound()),
    });
    await expect(thingAdaptor(iot).restoreDefaultPolicy('t', certArn)).resolves.toBeUndefined();
  });
});
