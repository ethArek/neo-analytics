export type NeoFSNodeLocation = {
  location: string;
  count: number;
};

export type NeoFSLiveSnapshot = {
  observedAt: Date;
  status: string | null;
  objectCount: bigint;
  containerCount: number | null;
  containersSizeBytes: number | null;
  capacityGiB: number | null;
  networkEpoch: number | null;
  networkMapVersion: number | null;
  epochDurationSec: number | null;
  storageNodeCount: number | null;
  storageNodeLocations: NeoFSNodeLocation[];
};

export type NeoFSDailyObjectPoint = {
  date: string;
  observedAt: string;
  reportedObjectCount: bigint;
  reportedObjectCountChange: bigint | null;
};

export type NeoFSDashboardData = {
  snapshot: NeoFSLiveSnapshot | null;
  history: NeoFSDailyObjectPoint[];
};
