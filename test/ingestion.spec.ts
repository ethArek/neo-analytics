import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type DailyStat, type IngestionCursor, Prisma } from '@prisma/client';
import { IngestionBusyError, IngestionService } from '../src/ingestion/ingestion.service';
import type {
  DailyAssetStatCreateRecord,
  DailyContractStatRecord,
  DailyMethodStatRecord,
  DailyStatUpsertRecord,
  DailyTransferCreateRecord,
  DailyTxCreateRecord,
  IngestionPrismaClient,
} from '../src/ingestion/ingestion.types';
import type { NeoClient } from '../src/neo-client/neo-client.interface';

class FakePrismaService implements IngestionPrismaClient {
  dailyTxData: DailyTxCreateRecord[] = [];
  dailyTransferData: DailyTransferCreateRecord[] = [];
  dailyAssetStatData: DailyAssetStatCreateRecord[] = [];
  dailyMethodStatData: DailyMethodStatRecord[] = [];
  dailyContractStatData: DailyContractStatRecord[] = [];
  dailyStatData: Record<string, DailyStatUpsertRecord> = {};
  ingestionCursorData: Record<
    string,
    { lastProcessedBlock?: number; lastProcessedTimestamp?: Date }
  > = {};
  ingestionLockData: Record<string, { expiresAt: Date; holder: string }> = {};

  dailyTx = {
    createMany: async ({ data }: { data: DailyTxCreateRecord[]; skipDuplicates?: boolean }) => {
      this.dailyTxData.push(...data);

      return { count: data.length };
    },
    deleteMany: async ({ where }: { where: { date: Date } }) => {
      const before = this.dailyTxData.length;
      this.dailyTxData = this.dailyTxData.filter(
        (tx) => tx.date.getTime() !== where.date.getTime(),
      );
      const after = this.dailyTxData.length;

      return { count: before - after };
    },
  };

  dailyTransfer = {
    createMany: async ({
      data,
    }: {
      data: DailyTransferCreateRecord[];
      skipDuplicates?: boolean;
    }) => {
      this.dailyTransferData.push(...data);

      return { count: data.length };
    },
    deleteMany: async ({ where }: { where: { date: Date } }) => {
      const before = this.dailyTransferData.length;
      this.dailyTransferData = this.dailyTransferData.filter(
        (transfer) => transfer.date.getTime() !== where.date.getTime(),
      );
      const after = this.dailyTransferData.length;

      return { count: before - after };
    },
  };

  dailyAssetStat = {
    createMany: async ({ data }: { data: DailyAssetStatCreateRecord[] }) => {
      this.dailyAssetStatData = data;

      return { count: data.length };
    },
    deleteMany: async ({ where }: { where: { date: Date } }) => {
      const before = this.dailyAssetStatData.length;
      this.dailyAssetStatData = this.dailyAssetStatData.filter(
        (stat) => stat.date.getTime() !== where.date.getTime(),
      );
      const after = this.dailyAssetStatData.length;

      return { count: before - after };
    },
  };

  dailyMethodStat = {
    createMany: async ({ data }: { data: DailyMethodStatRecord[] }) => {
      this.dailyMethodStatData = data;

      return { count: data.length };
    },
    deleteMany: async ({ where }: { where: { date: Date } }) => {
      const before = this.dailyMethodStatData.length;
      this.dailyMethodStatData = this.dailyMethodStatData.filter(
        (stat) => stat.date.getTime() !== where.date.getTime(),
      );
      const after = this.dailyMethodStatData.length;

      return { count: before - after };
    },
  };

  dailyContractStat = {
    createMany: async ({ data }: { data: DailyContractStatRecord[] }) => {
      this.dailyContractStatData = data;

      return { count: data.length };
    },
    deleteMany: async ({ where }: { where: { date: Date } }) => {
      const before = this.dailyContractStatData.length;
      this.dailyContractStatData = this.dailyContractStatData.filter(
        (stat) => stat.date.getTime() !== where.date.getTime(),
      );
      const after = this.dailyContractStatData.length;

      return { count: before - after };
    },
  };

  dailyStat = {
    findUnique: async ({ where }: { where: { date: Date } }) => {
      const key = where.date.toISOString();
      const record = this.dailyStatData[key];
      if (!record) {
        return null;
      }

      return this.buildDailyStat(where.date, record);
    },
    upsert: async ({
      where,
      update,
      create,
    }: {
      where: { date: Date };
      update: DailyStatUpsertRecord;
      create: DailyStatUpsertRecord;
    }) => {
      const key = where.date.toISOString();
      const record = { ...create, ...update };
      this.dailyStatData[key] = record;

      return this.buildDailyStat(where.date, record);
    },
    deleteMany: async ({ where }: { where: { date: Date } }) => {
      const key = where.date.toISOString();
      const existed = this.dailyStatData[key] ? 1 : 0;
      delete this.dailyStatData[key];

      return { count: existed };
    },
  };

  ingestionCursor = {
    upsert: async ({
      where,
      update,
      create,
    }: {
      where: { network: string };
      update: { lastProcessedBlock?: number; lastProcessedTimestamp?: Date };
      create: { network: string; lastProcessedBlock?: number; lastProcessedTimestamp?: Date };
    }) => {
      const key = where.network;
      const record = { ...create, ...update };
      this.ingestionCursorData[key] = record;

      return this.buildIngestionCursor(key, record);
    },
  };

  ingestionLock = {
    createMany: async ({
      data,
    }: {
      data: Array<{
        lockKey: string;
        holder: string;
        expiresAt: Date;
      }>;
      skipDuplicates?: boolean;
    }) => {
      let count = 0;

      for (const entry of data) {
        if (this.ingestionLockData[entry.lockKey]) {
          continue;
        }

        this.ingestionLockData[entry.lockKey] = {
          holder: entry.holder,
          expiresAt: entry.expiresAt,
        };
        count += 1;
      }

      return { count };
    },
    deleteMany: async ({
      where,
    }: {
      where: {
        lockKey?: string;
        holder?: string;
        expiresAt?: {
          lte: Date;
        };
      };
    }) => {
      let count = 0;

      for (const [lockKey, lock] of Object.entries(this.ingestionLockData)) {
        if (where.lockKey && lockKey !== where.lockKey) {
          continue;
        }

        if (where.holder && lock.holder !== where.holder) {
          continue;
        }

        if (where.expiresAt && lock.expiresAt > where.expiresAt.lte) {
          continue;
        }

        delete this.ingestionLockData[lockKey];
        count += 1;
      }

      return { count };
    },
  };

  $transaction = async <T>(callback: (tx: IngestionPrismaClient) => Promise<T>): Promise<T> =>
    callback(this);

  private buildDailyStat(date: Date, record: DailyStatUpsertRecord): DailyStat {
    const now = new Date();

    return {
      id: 1,
      date,
      totalTxCount: record.totalTxCount,
      oracleCount: record.oracleCount,
      transfersCount: record.transfersCount,
      gasClaimsCount: record.gasClaimsCount,
      othersCount: record.othersCount,
      realUsageTotal: record.realUsageTotal,
      totalTransfers: record.totalTransfers,
      uniqueSenders: record.uniqueSenders,
      uniqueReceivers: record.uniqueReceivers,
      uniqueAddresses: record.uniqueAddresses,
      neoVolumeRaw: new Prisma.Decimal(record.neoVolumeRaw),
      gasVolumeRaw: new Prisma.Decimal(record.gasVolumeRaw),
      blockCount: record.blockCount,
      createdAt: now,
      updatedAt: now,
    };
  }
  private buildIngestionCursor(
    network: string,
    record: { lastProcessedBlock?: number; lastProcessedTimestamp?: Date },
  ): IngestionCursor {
    const now = new Date();

    return {
      id: 1,
      network,
      lastProcessedBlock: record.lastProcessedBlock ?? null,
      lastProcessedTimestamp: record.lastProcessedTimestamp ?? null,
      updatedAt: now,
    };
  }
}

describe('IngestionService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('ingests transactions and aggregates stats', async () => {
    const neoClient: NeoClient = {
      fetchTransactionsForDay: async () => ({
        blockStart: 1,
        blockEnd: 2,
        transactions: [
          {
            txid: 'swap-1',
            timestamp: new Date().toISOString(),
            blockIndex: 1,
            invocation: { contract: '0xanycontract', method: 'swap' },
            transfers: [
              { from: 'a', to: 'b', asset: 'NEO', amount: '1' },
              { from: 'b', to: 'a', asset: 'GAS', amount: '10' },
            ],
            raw: {},
          },
          {
            txid: 'transfer-1',
            timestamp: new Date().toISOString(),
            blockIndex: 2,
            transfers: [{ from: 'a', to: 'b', asset: 'GAS', amount: '2' }],
            raw: {},
          },
        ],
      }),
    };

    const prisma = new FakePrismaService();
    const configService = new ConfigService({
      app: {
        neoNetwork: 'MainNet',
      },
    });

    const service = new IngestionService(neoClient, prisma, configService);
    await service.ingestDay('2024-05-01');

    expect(prisma.dailyTxData).toHaveLength(2);
    expect(prisma.dailyTransferData).toHaveLength(3);

    const stat = prisma.dailyStatData[new Date(Date.UTC(2024, 4, 1)).toISOString()];
    expect(stat.totalTxCount).toBe(2);
    expect(stat.transfersCount).toBe(2);
    expect(stat.gasClaimsCount).toBe(0);
    expect(stat.othersCount).toBe(0);
    expect(stat.realUsageTotal).toBe(2);
    expect(stat.totalTransfers).toBe(3);
    expect(stat.uniqueSenders).toBe(2);
    expect(stat.uniqueReceivers).toBe(2);
    expect(stat.uniqueAddresses).toBe(2);
    expect(BigInt(stat.neoVolumeRaw)).toBe(1n);
    expect(BigInt(stat.gasVolumeRaw)).toBe(12n);
    expect(stat.blockCount).toBe(2);

    const neoAsset = prisma.dailyAssetStatData.find((asset) => asset.asset === 'NEO');
    const gasAsset = prisma.dailyAssetStatData.find((asset) => asset.asset === 'GAS');
    expect(neoAsset?.transferCount).toBe(1);
    expect(neoAsset?.txCount).toBe(1);
    expect(neoAsset ? BigInt(neoAsset.volumeRaw) : null).toBe(1n);
    expect(gasAsset?.transferCount).toBe(2);
    expect(gasAsset?.txCount).toBe(2);
    expect(gasAsset ? BigInt(gasAsset.volumeRaw) : null).toBe(12n);

    expect(prisma.dailyMethodStatData).toHaveLength(1);
    expect(prisma.dailyMethodStatData[0].method).toBe('swap');
    expect(prisma.dailyMethodStatData[0].txCount).toBe(1);

    expect(prisma.dailyContractStatData).toHaveLength(1);
    expect(prisma.dailyContractStatData[0].contract).toBe('0xanycontract');
    expect(prisma.dailyContractStatData[0].txCount).toBe(1);
  });

  it('stores addresses, asset and amount from the same classified transfer', async () => {
    const token = { from: 'a', to: 'b', asset: '0xabc', amount: '42' };
    const neo = { from: 'c', to: 'd', asset: 'NEO', amount: '1' };
    const claim = { to: 'e', asset: 'GAS', amount: '7' };
    const base = { timestamp: '2024-05-02T12:00:00Z', raw: {} };
    const neoClient: NeoClient = {
      fetchTransactionsForDay: async () => ({
        transactions: [
          { ...base, txid: 'token', transfers: [token, neo] },
          { ...base, txid: 'claim', transfers: [neo, { asset: 'GAS' }, claim] },
        ],
      }),
    };
    const prisma = new FakePrismaService();
    const config = new ConfigService({ app: { neoNetwork: 'MainNet' } });
    await new IngestionService(neoClient, prisma, config).ingestDay('2024-05-02');

    expect(prisma.dailyTxData).toMatchObject([
      { type: 'NORMAL_TRANSFER', from: '0xa', to: '0xb', asset: '0xabc', amountRaw: '42' },
      { type: 'GAS_CLAIM', to: '0xe', asset: 'GAS', amountRaw: '7' },
    ]);
  });

  it('persists values exceeding int64 safely', async () => {
    const hugeAmount = '1008014113209251463173';
    const neoClient: NeoClient = {
      fetchTransactionsForDay: async () => ({
        transactions: [
          {
            txid: 'huge-neo-transfer',
            timestamp: new Date().toISOString(),
            blockIndex: 42,
            transfers: [{ from: 'a', to: 'b', asset: 'NEO', amount: hugeAmount }],
            raw: { amountRaw: BigInt(hugeAmount) },
          },
        ],
      }),
    };

    const prisma = new FakePrismaService();
    const configService = new ConfigService({
      app: {
        neoNetwork: 'MainNet',
      },
    });

    const service = new IngestionService(neoClient, prisma, configService);
    await service.ingestDay('2024-05-02');

    expect(prisma.dailyTxData).toHaveLength(1);
    expect(prisma.dailyTxData[0].amountRaw).toBe(hugeAmount);
    expect(prisma.dailyTxData[0].rawJson).toEqual({ amountRaw: hugeAmount });
    expect(prisma.dailyTransferData).toHaveLength(1);
    expect(prisma.dailyTransferData[0].amountRaw).toBe(hugeAmount);

    const stat = prisma.dailyStatData[new Date(Date.UTC(2024, 4, 2)).toISOString()];
    expect(stat.neoVolumeRaw).toBe(hugeAmount);
    expect(stat.gasVolumeRaw).toBe('0');
  });

  it('handles pagination, mixed classes, normalization, and JSON serialization during day ingestion', async () => {
    const circular: Record<string, unknown> = {
      label: 'root',
    };
    circular.self = circular;

    const timestamp = new Date('2024-05-03T12:00:00.000Z').toISOString();
    const neoClient: NeoClient = {
      fetchTransactionsForDay: jest.fn().mockImplementation((_date: string, cursor?: string) => {
        if (!cursor) {
          return Promise.resolve({
            nextCursor: 'page-2',
            blockStart: 10,
            blockEnd: 20,
            lastBlockIndex: 11,
            transactions: [
              {
                txid: 'swap-serialized',
                timestamp,
                blockIndex: 10,
                invocation: {
                  contract: 'ABCD',
                  method: ' Swap ',
                },
                transfers: [
                  { from: 'SenderA', to: 'ReceiverA', asset: ' tokenhash ', amount: '5' },
                  { from: 'SenderA', to: 'ReceiverA', asset: 'NEO', amount: '2' },
                ],
                raw: {
                  text: 'hello',
                  enabled: true,
                  finite: 1,
                  infinite: Number.POSITIVE_INFINITY,
                  bigint: 12n,
                  date: new Date('2024-05-03T00:00:00.000Z'),
                  buffer: Buffer.from('ab', 'hex'),
                  bytes: new Uint8Array([1, 2]),
                  list: [1, undefined, 'x'],
                  map: new Map([
                    ['a', 1],
                    ['b', undefined],
                  ]),
                  set: new Set(['alpha', 2]),
                  symbolValue: Symbol('demo'),
                  circular,
                },
              },
              {
                txid: 'gas-claim',
                timestamp,
                blockIndex: 11,
                transfers: [{ from: ' ', to: 'ReceiverGas', asset: 'GAS', amount: '10' }],
                raw: {},
              },
            ],
          });
        }

        return Promise.resolve({
          blockStart: 10,
          blockEnd: 20,
          lastBlockIndex: 20,
          transactions: [
            {
              txid: 'normal-transfer',
              timestamp,
              blockIndex: 12,
              invocation: {
                method: '   ',
                contract: '   ',
              },
              transfers: [
                { from: 'Alice', to: 'Bob', asset: 'customasset', amount: '9' },
                { from: 'Alice', to: 'Bob', asset: 'badasset', amount: 'not-a-number' },
              ],
              raw: {},
            },
            {
              txid: 'ignored-empty',
              timestamp,
              raw: {},
            },
            {
              txid: 'swap-second',
              timestamp,
              blockIndex: 14,
              invocation: {
                contract: '0xABCD',
                method: 'SWAP',
              },
              transfers: [
                { from: 'senderB', to: 'receiverB', asset: 'gas', amount: '3' },
                { from: 'senderB', to: 'receiverC', asset: 'neo', amount: '4' },
              ],
              raw: {},
            },
          ],
        });
      }),
    };
    const prisma = new FakePrismaService();
    const configService = new ConfigService({
      app: {
        neoNetwork: 'MainNet',
      },
    });
    const service = new IngestionService(neoClient, prisma, configService);
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    Object.defineProperty(service, 'txBatchSize', { value: 1 });
    Object.defineProperty(service, 'transferBatchSize', { value: 1 });

    try {
      await service.ingestDay('2024-05-03');
      expect(logSpy).toHaveBeenCalledWith(
        'Ingestion progress for 2024-05-03: page 1, blocks 10-11, +2 tx, total 2 tx, 2/11 blocks (18.2%).',
      );
      expect(logSpy).toHaveBeenCalledWith(
        'Ingestion progress for 2024-05-03: page 2, blocks 10-20, +3 tx, total 5 tx, 11/11 blocks (100.0%).',
      );
    } finally {
      logSpy.mockRestore();
    }

    expect(neoClient.fetchTransactionsForDay).toHaveBeenCalledTimes(2);
    expect(prisma.dailyTxData).toHaveLength(5);
    expect(prisma.dailyTransferData).toHaveLength(6);

    const stat = prisma.dailyStatData[new Date(Date.UTC(2024, 4, 3)).toISOString()];
    expect(stat.totalTxCount).toBe(5);
    expect(stat.oracleCount).toBe(0);
    expect(stat.transfersCount).toBe(3);
    expect(stat.gasClaimsCount).toBe(1);
    expect(stat.othersCount).toBe(1);
    expect(stat.realUsageTotal).toBe(4);
    expect(stat.totalTransfers).toBe(6);
    expect(stat.uniqueSenders).toBe(3);
    expect(stat.uniqueReceivers).toBe(5);
    expect(stat.uniqueAddresses).toBe(8);
    expect(stat.neoVolumeRaw).toBe('6');
    expect(stat.gasVolumeRaw).toBe('13');
    expect(stat.blockCount).toBe(11);

    expect(prisma.ingestionCursorData.MainNet?.lastProcessedBlock).toBe(14);
    expect(prisma.dailyMethodStatData).toHaveLength(1);
    expect(prisma.dailyMethodStatData[0].method).toBe('swap');
    expect(prisma.dailyMethodStatData[0].txCount).toBe(2);
    expect(prisma.dailyContractStatData).toHaveLength(1);
    expect(prisma.dailyContractStatData[0].contract).toBe('0xabcd');
    expect(prisma.dailyContractStatData[0].txCount).toBe(2);

    const serialized = prisma.dailyTxData.find((tx) => tx.txid === 'swap-serialized');
    expect(serialized?.asset).toBe('0xtokenhash');
    expect(serialized?.amountRaw).toBe('5');
    expect(serialized?.from).toBe('0xsendera');
    expect(serialized?.to).toBe('0xreceivera');
    expect(serialized?.method).toBe('swap');
    expect(serialized?.contract).toBe('0xabcd');
    expect(serialized?.rawJson).toEqual(
      expect.objectContaining({
        text: 'hello',
        enabled: true,
        finite: 1,
        infinite: null,
        bigint: '12',
        date: '2024-05-03T00:00:00.000Z',
        buffer: '0xab',
        bytes: '0x0102',
        list: [1, null, 'x'],
        map: [
          ['a', 1],
          ['b', null],
        ],
        set: ['alpha', 2],
        symbolValue: 'Symbol(demo)',
      }),
    );
    expect(serialized?.rawJson).toMatchObject({
      circular: {
        label: 'root',
        self: '[Circular]',
      },
    });
  });

  it('stores oracle notifications as ORACLE transactions and tracks them separately', async () => {
    const timestamp = new Date('2024-05-08T12:00:00.000Z').toISOString();
    const neoClient: NeoClient = {
      fetchTransactionsForDay: async () => ({
        blockStart: 30,
        blockEnd: 30,
        transactions: [
          {
            txid: 'oracle-request',
            timestamp,
            blockIndex: 30,
            raw: {
              applicationLog: {
                notifications: [
                  {
                    event_name: 'OracleRequested',
                    contract: '0x017520f068fd602082fe5572596185e62a4ad991',
                  },
                ],
              },
            },
          },
        ],
      }),
    };
    const prisma = new FakePrismaService();
    const configService = new ConfigService({
      app: {
        neoNetwork: 'MainNet',
      },
    });
    const service = new IngestionService(neoClient, prisma, configService);

    await service.ingestDay('2024-05-08');

    expect(prisma.dailyTxData).toHaveLength(1);
    expect(prisma.dailyTxData[0].type).toBe('ORACLE');
    expect(prisma.dailyTxData[0].transferCount).toBe(0);

    const stat = prisma.dailyStatData[new Date(Date.UTC(2024, 4, 8)).toISOString()];
    expect(stat.totalTxCount).toBe(1);
    expect(stat.oracleCount).toBe(1);
    expect(stat.othersCount).toBe(0);
    expect(stat.gasClaimsCount).toBe(0);
    expect(stat.realUsageTotal).toBe(1);
  });

  it('keeps block count at zero and does not update cursor when block index is missing', async () => {
    const neoClient: NeoClient = {
      fetchTransactionsForDay: async () => ({
        transactions: [
          {
            txid: 'no-block',
            timestamp: new Date('2024-05-04T12:00:00.000Z').toISOString(),
            transfers: [{ from: 'a', to: 'b', asset: 'NEO', amount: '1' }],
            raw: {},
          },
        ],
      }),
    };
    const prisma = new FakePrismaService();
    const configService = new ConfigService({
      app: {
        neoNetwork: 'MainNet',
      },
    });
    const service = new IngestionService(neoClient, prisma, configService);

    await service.ingestDay('2024-05-04');

    const stat = prisma.dailyStatData[new Date(Date.UTC(2024, 4, 4)).toISOString()];
    expect(stat.blockCount).toBe(0);
    expect(prisma.ingestionCursorData).toEqual({});
  });

  it('supports range ingestion fallback and paginated day loading', async () => {
    const fallbackDate = '2024-05-05';
    const start = new Date('2024-05-05T10:00:00.000Z');
    const end = new Date('2024-05-05T10:10:00.000Z');
    const neoClient: NeoClient = {
      fetchTransactionsForDay: jest.fn().mockImplementation((date: string, cursor?: string) => {
        expect(date).toBe(fallbackDate);
        if (!cursor) {
          return Promise.resolve({
            nextCursor: 'p2',
            transactions: [
              {
                txid: 'w1',
                timestamp: start.toISOString(),
                blockIndex: 21,
                invocation: {
                  method: 'swap',
                  contract: 'abcd',
                },
                transfers: [
                  { from: 'aa', to: 'bb', asset: 'NEO', amount: '2' },
                  { from: 'bb', to: 'aa', asset: 'GAS', amount: '5' },
                ],
                raw: {},
              },
            ],
          });
        }

        return Promise.resolve({
          blockStart: 21,
          blockEnd: 22,
          transactions: [
            {
              txid: 'w2',
              timestamp: end.toISOString(),
              blockIndex: 22,
              transfers: [{ from: 'cc', to: 'dd', asset: 'token', amount: '1' }],
              raw: {},
            },
          ],
        });
      }),
    };
    const prisma = new FakePrismaService();
    const configService = new ConfigService({
      app: {
        neoNetwork: 'MainNet',
      },
    });
    const service = new IngestionService(neoClient, prisma, configService);

    await service.ingestWindow(start, end);

    expect(neoClient.fetchTransactionsForDay).toHaveBeenCalledTimes(2);
    expect(prisma.dailyTxData).toHaveLength(2);
    expect(prisma.dailyTransferData).toHaveLength(3);

    const stat = prisma.dailyStatData[new Date(Date.UTC(2024, 4, 5)).toISOString()];
    expect(stat.totalTxCount).toBe(2);
    expect(stat.transfersCount).toBe(2);
    expect(stat.blockCount).toBe(2);
  });

  it('repairs both UTC days when an ingestion window crosses midnight', async () => {
    const neoClient = {
      fetchTransactionsForDay: jest
        .fn<
          ReturnType<NeoClient['fetchTransactionsForDay']>,
          Parameters<NeoClient['fetchTransactionsForDay']>
        >()
        .mockResolvedValue({
          transactions: [],
        }),
    };
    const service = new IngestionService(neoClient, new FakePrismaService(), new ConfigService());

    await service.ingestWindow(
      new Date('2026-03-01T23:55:00.000Z'),
      new Date('2026-03-02T00:05:00.000Z'),
    );

    expect(neoClient.fetchTransactionsForDay.mock.calls).toEqual([
      ['2026-03-01', undefined],
      ['2026-03-02', undefined],
    ]);
  });

  it('supports range ingestion with paginated range API', async () => {
    const start = new Date('2024-05-06T10:00:00.000Z');
    const end = new Date('2024-05-06T10:10:00.000Z');
    const neoClient: NeoClient = {
      fetchTransactionsForDay: jest.fn().mockResolvedValue({
        blockStart: 30,
        blockEnd: 31,
        transactions: [
          {
            txid: 'range-1',
            timestamp: start.toISOString(),
            blockIndex: 30,
            transfers: [{ from: 'x', to: 'y', asset: 'NEO', amount: '1' }],
            raw: {},
          },
          {
            txid: 'range-2',
            timestamp: end.toISOString(),
            blockIndex: 31,
            transfers: [{ from: 'y', to: 'z', asset: 'GAS', amount: '2' }],
            raw: {},
          },
        ],
      }),
      fetchTransactionsForRange: jest
        .fn()
        .mockImplementation((_start: Date, _end: Date, cursor?: string) => {
          if (!cursor) {
            return Promise.resolve({
              nextCursor: 'next',
              blockStart: 30,
              blockEnd: 31,
              transactions: [
                {
                  txid: 'range-1',
                  timestamp: start.toISOString(),
                  blockIndex: 30,
                  transfers: [{ from: 'x', to: 'y', asset: 'NEO', amount: '1' }],
                  raw: {},
                },
              ],
            });
          }

          return Promise.resolve({
            transactions: [
              {
                txid: 'range-2',
                timestamp: end.toISOString(),
                blockIndex: 31,
                transfers: [{ from: 'y', to: 'z', asset: 'GAS', amount: '2' }],
                raw: {},
              },
            ],
          });
        }),
    };
    const prisma = new FakePrismaService();
    const configService = new ConfigService({
      app: {
        neoNetwork: 'MainNet',
      },
    });
    const service = new IngestionService(neoClient, prisma, configService);

    await service.ingestWindow(start, end);

    expect(neoClient.fetchTransactionsForRange).not.toHaveBeenCalled();
    expect(neoClient.fetchTransactionsForDay).toHaveBeenCalledTimes(1);
    expect(prisma.dailyTxData).toHaveLength(2);
    expect(prisma.dailyTransferData).toHaveLength(2);

    const stat = prisma.dailyStatData[new Date(Date.UTC(2024, 4, 6)).toISOString()];
    expect(stat.totalTxCount).toBe(2);
    expect(stat.blockCount).toBe(2);
  });

  it('preserves the previous day on page failure and counts overlapping pages once on retry', async () => {
    const date = '2024-05-07';
    const timestamp = date + 'T10:00:00Z';
    const original = { txid: 'original', timestamp, raw: {} };
    const replacement = {
      txid: 'replacement',
      timestamp,
      transfers: [{ from: 'a', to: 'b', asset: 'NEO', amount: '3' }],
      raw: {},
    };
    const neoClient: NeoClient = {
      fetchTransactionsForDay: async () => ({ transactions: [original] }),
    };
    const prisma = new FakePrismaService();
    const service = new IngestionService(neoClient, prisma, new ConfigService());
    Object.defineProperty(service, 'txBatchSize', { value: 1 });
    await service.ingestDay(date);

    const page = { transactions: [replacement], nextCursor: 'second' };
    jest
      .spyOn(neoClient, 'fetchTransactionsForDay')
      .mockResolvedValueOnce(page)
      .mockRejectedValueOnce(new Error('Dora unavailable'))
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce({ transactions: [replacement] });

    await expect(service.rebuildDay(date)).rejects.toThrow('Dora unavailable');
    expect(prisma.dailyTxData).toMatchObject([{ txid: 'original' }]);
    expect(await service.isDayIngested(date)).toBe(true);

    await service.rebuildDay(date);
    expect(prisma.dailyTxData).toMatchObject([{ txid: 'replacement' }]);
    expect(prisma.dailyTransferData).toHaveLength(1);
    expect(prisma.dailyStatData[new Date(date).toISOString()]).toMatchObject({
      totalTxCount: 1,
      totalTransfers: 1,
      neoVolumeRaw: '3',
    });
  });

  it('checks existing day status and rebuilds by re-ingesting', async () => {
    let responseTxId = 'first-pass';
    const neoClient: NeoClient = {
      fetchTransactionsForDay: async () => ({
        transactions: [
          {
            txid: responseTxId,
            timestamp: new Date('2024-05-07T10:00:00.000Z').toISOString(),
            blockIndex: 100,
            transfers: [{ from: 'a', to: 'b', asset: 'NEO', amount: '1' }],
            raw: {},
          },
        ],
      }),
    };
    const prisma = new FakePrismaService();
    const configService = new ConfigService({
      app: {
        neoNetwork: 'MainNet',
      },
    });
    const service = new IngestionService(neoClient, prisma, configService);

    expect(await service.isDayIngested('2024-05-07')).toBe(false);
    await service.ingestDay('2024-05-07');
    expect(await service.isDayIngested('2024-05-07')).toBe(true);

    responseTxId = 'second-pass';
    await service.rebuildDay('2024-05-07');

    expect(prisma.dailyTxData).toHaveLength(1);
    expect(prisma.dailyTxData[0].txid).toBe('second-pass');
  });

  it('throws IngestionBusyError when a day lock is already active', async () => {
    const neoClient: NeoClient = {
      fetchTransactionsForDay: async () => ({ transactions: [] }),
    };
    const prisma = new FakePrismaService();
    prisma.ingestionLockData['MainNet:2024-05-07'] = {
      holder: 'other-worker',
      expiresAt: new Date(Date.now() + 60_000),
    };
    const service = new IngestionService(
      neoClient,
      prisma,
      new ConfigService({ app: { neoNetwork: 'MainNet' } }),
    );

    await expect(service.ingestDay('2024-05-07')).rejects.toThrow(IngestionBusyError);
  });

  it('aborts ingestion when Dora repeats a pagination cursor', async () => {
    const neoClient: NeoClient = {
      fetchTransactionsForDay: async () => ({
        transactions: [],
        nextCursor: 'stuck-cursor',
      }),
    };
    const prisma = new FakePrismaService();
    const service = new IngestionService(neoClient, prisma, new ConfigService());

    await expect(service.ingestDay('2024-05-07')).rejects.toThrow(
      'Repeated Dora cursor for 2024-05-07.',
    );
  });

  it('preserves the original ingestion error when releasing the day lock fails', async () => {
    const neoClient: NeoClient = {
      fetchTransactionsForDay: async () => {
        throw new Error('Dora request failed');
      },
    };
    const prisma = new FakePrismaService();
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const originalDeleteMany = prisma.ingestionLock.deleteMany;
    prisma.ingestionLock.deleteMany = async (args) => {
      if (args.where.holder) {
        throw new Error('DB connection lost');
      }

      return originalDeleteMany(args);
    };
    const service = new IngestionService(neoClient, prisma, new ConfigService());

    await expect(service.ingestDay('2024-05-07')).rejects.toThrow('Dora request failed');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Failed to release ingestion lock for 2024-05-07'),
    );
  });
});
