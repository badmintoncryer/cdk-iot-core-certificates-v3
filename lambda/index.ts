import { IoT } from '@aws-sdk/client-iot';
import { S3 } from '@aws-sdk/client-s3';
import {
  CloudFormationCustomResourceEvent as Event,
} from 'aws-lambda';
import { iotAdaptor } from './adapters/iot';
import { thingAdaptor } from './adapters/thing';
import { saveFiles, sendResponse } from './save-files';

const thingHandler = thingAdaptor(iotAdaptor(new IoT()));

/**
 * Response for the CDK custom resource provider framework.
 *
 * The provider framework ignores `Status`, so failures must be thrown
 * instead of being returned. Otherwise CloudFormation treats them as success.
 */
interface OnEventResponse {
  PhysicalResourceId: string;
  Data?: Record<string, string>;
  /**
   * Redacts `Data` from the provider framework logs and masks it in CloudFormation,
   * because it contains the private key.
   */
  NoEcho?: boolean;
}

const createThing = async (thingName: string): Promise<OnEventResponse> => {
  const { thingArn, certId, certPem, privKey } = await thingHandler.create(thingName);

  return {
    PhysicalResourceId: thingArn,
    Data: {
      thingArn,
      certId,
      certPem,
      privKey,
    },
    NoEcho: true,
  };
};

/**
 * Handles the resource that replaces the default policy with a user-defined one.
 * It is a separate resource so that the thing and certificate resource never gets an update,
 * which could not return the private key again.
 */
const handleRemoveDefaultPolicy = async (event: Event): Promise<OnEventResponse> => {
  const thingName: string = event.ResourceProperties.ThingName;
  const certificateArn: string = event.ResourceProperties.CertificateArn;
  // Keep one physical ID so that a rename updates this resource instead of replacing it.
  const physicalResourceId = event.RequestType === 'Create' ? `${event.LogicalResourceId}-${event.RequestId}` : event.PhysicalResourceId;

  switch (event.RequestType) {
    case 'Create':
    case 'Update':
      await thingHandler.removeDefaultPolicy(thingName, certificateArn);
      return { PhysicalResourceId: physicalResourceId };
    case 'Delete':
      await thingHandler.restoreDefaultPolicy(thingName, certificateArn);
      return { PhysicalResourceId: physicalResourceId };
    default:
      throw new Error('Received invalid request type');
  }
};

const s3 = new S3();

export const handler = async (event: Event): Promise<OnEventResponse | void> => {
  if (event.ResourceProperties.Action === 'SaveFiles') {
    // Invoked directly by CloudFormation; the response goes to the pre-signed URL.
    return saveFiles(event, {
      putObject: async (bucket, key, body) => {
        await s3.putObject({ Bucket: bucket, Key: key, Body: body });
      },
      sendResponse,
    });
  }
  if (event.ResourceProperties.Action === 'RemoveDefaultPolicy') {
    return handleRemoveDefaultPolicy(event);
  }

  const thingName: string = event.ResourceProperties.ThingName;

  switch (event.RequestType) {
    case 'Create':
      return createThing(thingName);
    case 'Update': {
      const oldThingName: string | undefined = event.OldResourceProperties?.ThingName;
      if (oldThingName !== thingName) {
        // Returning a new physical ID makes CloudFormation delete the old thing afterwards.
        console.info(`Thing name changed from ${oldThingName} to ${thingName}, creating a new thing`);
        return createThing(thingName);
      }
      return { PhysicalResourceId: event.PhysicalResourceId };
    }
    case 'Delete':
      await thingHandler.delete(thingName);
      return { PhysicalResourceId: event.PhysicalResourceId };
    default:
      throw new Error('Received invalid request type');
  }
};
