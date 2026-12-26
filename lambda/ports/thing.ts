export type CreateThingResponse = {
  certId: string;
  certPem: string;
  privKey: string;
  thingArn: string;
};

export interface ThingPort {
  create: (thingName: string) => Promise<CreateThingResponse>;
  delete: (thingName: string) => Promise<void>;
  /** Detaches and deletes the default policy that `create` made for the thing. */
  removeDefaultPolicy: (thingName: string, certificateArn: string) => Promise<void>;
  /** Creates the default policy again and attaches it to the certificate. */
  restoreDefaultPolicy: (thingName: string, certificateArn: string) => Promise<void>;
}
