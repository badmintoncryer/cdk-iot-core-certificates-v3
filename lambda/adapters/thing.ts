import { IotPort } from '../ports/iot';
import { ThingPort } from '../ports/thing';

const isNotFound = (err: unknown): boolean =>
  (err as { name?: string } | undefined)?.name === 'ResourceNotFoundException';

const isAlreadyExists = (err: unknown): boolean =>
  (err as { name?: string } | undefined)?.name === 'ResourceAlreadyExistsException';

/**
 * Runs a delete step and treats "already gone" as success,
 * so that a retried or partial delete does not get stuck.
 */
const ignoreNotFound = async (step: () => Promise<unknown>, description: string): Promise<void> => {
  try {
    await step();
    console.info(description);
  } catch (err) {
    if (isNotFound(err)) {
      console.info(`${description} (skipped: not found)`);
      return;
    }
    throw err;
  }
};

export const thingAdaptor = (iotAdaptor: IotPort): ThingPort => {
  return {
    create: async (thingName) => {
      const { thingArn } = await iotAdaptor.createThing({
        thingName: thingName,
      });
      console.info(`Thing created with ARN: ${thingArn}`);
      const { certificateId, certificateArn, certificatePem, keyPair } =
                await iotAdaptor.createKeysAndCertificates();
      const { PrivateKey } = keyPair!;
      const { policyArn } = await iotAdaptor.createPolicy(thingName);
      console.info(`Policy created with ARN: ${policyArn}`);
      await iotAdaptor.attachPrincipalPolicy({
        policyName: thingName,
        principal: certificateArn!,
      });
      console.info('Policy attached to certificate');
      await iotAdaptor.attachThingPrincipal({
        principal: certificateArn!,
        thingName: thingName,
      });
      console.info('Certificate attached to thing');
      return {
        certId: certificateId!,
        certPem: certificatePem!,
        privKey: PrivateKey!,
        thingArn: thingArn!,
      };
    },
    delete: async (thingName) => {
      let principals: string[] = [];
      try {
        principals = (await iotAdaptor.listThingPrincipals(thingName)).principals ?? [];
      } catch (err) {
        if (!isNotFound(err)) throw err;
        console.info(`Thing ${thingName} not found, skipping certificate cleanup`);
      }

      for (const certificateArn of principals) {
        await ignoreNotFound(
          () => iotAdaptor.detachPrincipalPolicy({ policyName: thingName, principal: certificateArn }),
          `Policy detached from certificate ${certificateArn}`,
        );
        await ignoreNotFound(
          () => iotAdaptor.detachThingPrincipal({ principal: certificateArn, thingName: thingName }),
          `Certificate ${certificateArn} detached from thing ${thingName}`,
        );
        await ignoreNotFound(
          () => iotAdaptor.updateCertificateToInactive(certificateArn),
          `Certificate marked as inactive: ${certificateArn}`,
        );
        await ignoreNotFound(
          () => iotAdaptor.deleteCertificate(certificateArn),
          `Certificate deleted: ${certificateArn}`,
        );
      }

      // Delete the thing once, after all certificates are gone (also when it had none).
      await ignoreNotFound(() => iotAdaptor.deleteThing(thingName), `Thing deleted: ${thingName}`);
      await ignoreNotFound(() => iotAdaptor.deletePolicy(thingName), `Policy deleted: ${thingName}`);
    },
    removeDefaultPolicy: async (thingName, certificateArn) => {
      await ignoreNotFound(
        () => iotAdaptor.detachPrincipalPolicy({ policyName: thingName, principal: certificateArn }),
        `Default policy detached from certificate ${certificateArn}`,
      );
      await ignoreNotFound(() => iotAdaptor.deletePolicy(thingName), `Default policy deleted: ${thingName}`);
    },
    restoreDefaultPolicy: async (thingName, certificateArn) => {
      try {
        await iotAdaptor.createPolicy(thingName);
        console.info(`Default policy created: ${thingName}`);
      } catch (err) {
        if (!isAlreadyExists(err)) throw err;
        console.info(`Default policy already exists: ${thingName}`);
      }
      // The certificate is already gone when the whole stack is being deleted.
      await ignoreNotFound(
        () => iotAdaptor.attachPrincipalPolicy({ policyName: thingName, principal: certificateArn }),
        `Default policy attached to certificate ${certificateArn}`,
      );
    },
  };
};
