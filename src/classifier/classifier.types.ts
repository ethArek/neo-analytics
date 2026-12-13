export type ClassifiedResult = {
  type: import('./classifier').ClassifiedType;
  transfer?: import('../neo-client/neo-client.interface').NeoTransfer;
  reason: string;
};
