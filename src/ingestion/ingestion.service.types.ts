import type {
  DailyAssetStatRecord,
  DailyContractStatRecord,
  DailyMethodStatRecord,
  DailyStatRecord,
  DailyTransferCreateRecord,
  DailyTxCreateRecord,
} from './ingestion.types';

export type BlockRange = {
  start: number;
  end: number;
};

export type AssetAggregate = {
  transferCount: number;
  txCount: number;
  senders: Set<string>;
  receivers: Set<string>;
  volumeRaw: bigint;
};

export type MethodAggregate = {
  key: string;
  count: number;
};

export type ContractAggregate = {
  key: string;
  count: number;
};

export type DailySummary = {
  dailyAssetStats: DailyAssetStatRecord[];
  dailyMethodStats: DailyMethodStatRecord[];
  dailyContractStats: DailyContractStatRecord[];
  dailyStat: DailyStatRecord;
};

export type BlockIndexState = {
  minBlockIndex?: number;
  maxBlockIndex?: number;
};

export type StreamState = BlockIndexState & {
  directory: string;
  batchCount: number;
  seenTxids: Set<string>;
  day: Date;
  txBuffer: DailyTxCreateRecord[];
  transferBuffer: DailyTransferCreateRecord[];
  assetMap: Map<string, AssetAggregate>;
  methodMap: Map<string, MethodAggregate>;
  contractMap: Map<string, ContractAggregate>;
  senders: Set<string>;
  receivers: Set<string>;
  addresses: Set<string>;
  oracleCount: number;
  transfersCount: number;
  gasClaimsCount: number;
  othersCount: number;
  neoVolumeRaw: bigint;
  gasVolumeRaw: bigint;
  totalTxCount: number;
  totalTransfers: number;
  lastProcessedBlock?: number;
  lastProcessedTimestamp?: Date;
};
