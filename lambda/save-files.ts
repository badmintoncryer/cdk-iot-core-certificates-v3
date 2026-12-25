import { request } from 'node:https';
import { CloudFormationCustomResourceEvent as Event } from 'aws-lambda';

/**
 * Writes the certificate and private key files to S3.
 *
 * CloudFormation invokes this directly, not through the CDK provider framework,
 * because the framework logs the request properties, and they hold the private key.
 * Nothing here logs the event or the file contents.
 */
export interface SaveFilesDeps {
  putObject: (bucket: string, key: string, body: string) => Promise<void>;
  sendResponse: (url: string, body: string) => Promise<void>;
}

export const saveFiles = async (event: Event, deps: SaveFilesDeps): Promise<void> => {
  const physicalResourceId = event.RequestType === 'Create'
    ? `${event.LogicalResourceId}-${event.RequestId}`
    : event.PhysicalResourceId;

  let status: 'SUCCESS' | 'FAILED' = 'SUCCESS';
  let reason = 'SUCCESS';
  try {
    // On delete the files are kept, as BucketDeployment did by default.
    if (event.RequestType !== 'Delete') {
      const { BucketName, CertKey, PrivKeyKey, CertPem, PrivKey } = event.ResourceProperties;
      await deps.putObject(BucketName, CertKey, CertPem);
      await deps.putObject(BucketName, PrivKeyKey, PrivKey);
      console.info(`Saved the certificate files to s3://${BucketName}/`);
    }
  } catch (err) {
    status = 'FAILED';
    reason = `Failed to save the certificate files: ${(err as Error).name}: ${(err as Error).message}`;
    console.error(reason);
  }

  await deps.sendResponse(event.ResponseURL, JSON.stringify({
    Status: status,
    Reason: reason,
    PhysicalResourceId: physicalResourceId,
    StackId: event.StackId,
    RequestId: event.RequestId,
    LogicalResourceId: event.LogicalResourceId,
  }));
};

/**
 * Sends the custom resource response to the pre-signed URL, with a few retries.
 */
export const sendResponse = async (url: string, body: string): Promise<void> => {
  const put = () => new Promise<void>((resolve, reject) => {
    const req = request(url, {
      method: 'PUT',
      headers: { 'content-type': '', 'content-length': Buffer.byteLength(body) },
    }, (res) => {
      res.resume();
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
        resolve();
      } else {
        reject(new Error(`Unexpected status ${res.statusCode} from the response URL`));
      }
    });
    req.on('error', reject);
    req.end(body);
  });

  for (let attempt = 1; ; attempt++) {
    try {
      return await put();
    } catch (err) {
      if (attempt >= 4) throw err;
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
};
