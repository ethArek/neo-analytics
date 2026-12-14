import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { ClassifiedType, classifyTransaction } from '../classifier/classifier';
import {
  normalizeAddress,
  normalizeAsset,
  normalizeContract,
  normalizeMethod,
} from '../common/normalize.utils';
import { PrismaService } from '../common/prisma.service';
import type {
  NeoClient,
  NeoPagedResponse,
  NeoTransaction,
} from '../neo-client/neo-client.interface';
import { NEO_CLIENT } from '../neo-client/neo-client.provider';
import { formatDate, parseDate } from './date-utils';
import type {
  AssetAggregate,
  BlockIndexState,
  BlockRange,
  ContractAggregate,
  DailySummary,
  MethodAggregate,
  StreamState,
} from './ingestion.service.types';
import type {
  DailyAssetStatCreateRecord,
  DailyAssetStatRecord,
  DailyContractStatRecord,
  DailyMethodStatRecord,
  DailyStatRecord,
  DailyStatUpsertRecord,
  IngestionPrismaClient,
} from './ingestion.types';

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const INGESTION_LOCK_TTL_MS = 6 * 60 * 60 * 1000;

export class IngestionBusyError extends Error {
  constructor(readonly date: string) {
    super(`Ingestion already running for ${date}.`);
    this.name = IngestionBusyError.name;
  }
}

@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);
  private readonly txBatchSize = 1000;
  private readonly transferBatchSize = 5000;

  constructor(
    @Inject(NEO_CLIENT) private readonly neoClient: NeoClient,
    @Inject(PrismaService) private readonly prisma: IngestionPrismaClient,
    @Inject(ConfigService) private readonly configService: ConfigService,
  ) {}

  async ingestDay(date: string): Promise<void> {
    const normalizedDate = formatDate(parseDate(date), 'UTC');

    await this.withDayLock(normalizedDate, async () => {
      // Stage full batches outside the database so Dora requests never hold a transaction open.
      const directory = await mkdtemp(join(tmpdir(), 'neo-ingest-'));
      try {
        await this.importDay(normalizedDate, directory);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  }

  private async importDay(normalizedDate: string, directory: string): Promise<void> {
    this.logger.log(`Starting ingestion for ${normalizedDate}.`);
    const day = parseDate(normalizedDate);

    const state: StreamState = {
      directory,
      batchCount: 0,
      seenTxids: new Set(),
      day,
      txBuffer: [],
      transferBuffer: [],
      assetMap: new Map<string, AssetAggregate>(),
      methodMap: new Map<string, MethodAggregate>(),
      contractMap: new Map<string, ContractAggregate>(),
      senders: new Set<string>(),
      receivers: new Set<string>(),
      addresses: new Set<string>(),
      oracleCount: 0,
      transfersCount: 0,
      gasClaimsCount: 0,
      othersCount: 0,
      neoVolumeRaw: 0n,
      gasVolumeRaw: 0n,
      totalTxCount: 0,
      totalTransfers: 0,
    };

    let cursor: string | undefined;
    let blockRange: BlockRange | undefined;
    let page = 0;
    const cursors = new Set<string>();

    do {
      const pageCursor = cursor;
      const response = await this.neoClient.fetchTransactionsForDay(normalizedDate, cursor);
      page += 1;
      cursor = response.nextCursor;
      if (cursor) {
        if (cursors.has(cursor)) {
          throw new Error(`Repeated Dora cursor for ${normalizedDate}.`);
        }
        cursors.add(cursor);
      }

      if (!blockRange && response.blockStart !== undefined && response.blockEnd !== undefined) {
        blockRange = { start: response.blockStart, end: response.blockEnd };
      }

      await this.processTransactionBatch(response.transactions, state);
      this.logDayIngestionProgress(normalizedDate, page, pageCursor, response, state, blockRange);
    } while (cursor);

    const dailyAssetStats: DailyAssetStatRecord[] = Array.from(state.assetMap.entries()).map(
      ([asset, aggregate]) => ({
        date: day,
        asset,
        transferCount: aggregate.transferCount,
        txCount: aggregate.txCount,
        uniqueSenders: aggregate.senders.size,
        uniqueReceivers: aggregate.receivers.size,
        volumeRaw: aggregate.volumeRaw,
      }),
    );

    const dailyMethodStats: DailyMethodStatRecord[] = Array.from(state.methodMap.values()).map(
      (stat) => ({
        date: day,
        method: stat.key,
        txCount: stat.count,
      }),
    );

    const dailyContractStats: DailyContractStatRecord[] = Array.from(
      state.contractMap.values(),
    ).map((stat) => ({
      date: day,
      contract: stat.key,
      txCount: stat.count,
    }));

    const blockCount = this.resolveBlockCount(blockRange, state);
    const dailyStat: DailyStatRecord = {
      date: day,
      totalTxCount: state.totalTxCount,
      oracleCount: state.oracleCount,
      transfersCount: state.transfersCount,
      gasClaimsCount: state.gasClaimsCount,
      othersCount: state.othersCount,
      realUsageTotal: state.totalTxCount - state.gasClaimsCount,
      totalTransfers: state.totalTransfers,
      uniqueSenders: state.senders.size,
      uniqueReceivers: state.receivers.size,
      uniqueAddresses: state.addresses.size,
      neoVolumeRaw: state.neoVolumeRaw,
      gasVolumeRaw: state.gasVolumeRaw,
      blockCount,
    };

    await this.saveDay(state, {
      dailyAssetStats,
      dailyMethodStats,
      dailyContractStats,
      dailyStat,
    });
    const rangeLabel =
      blockRange && blockRange.start <= blockRange.end
        ? ` (blocks ${blockRange.start}-${blockRange.end})`
        : '';
    this.logger.log(
      `Ingested ${state.totalTxCount} transactions for ${normalizedDate}${rangeLabel}.`,
    );
  }

  async isDayIngested(date: string): Promise<boolean> {
    const day = parseDate(date);
    const record = await this.prisma.dailyStat.findUnique({
      where: { date: day },
    });

    return Boolean(record);
  }

  async rebuildDay(date: string): Promise<void> {
    const normalizedDate = formatDate(parseDate(date), 'UTC');

    await this.ingestDay(normalizedDate);
  }

  async ingestWindow(start: Date, end: Date): Promise<void> {
    const startIso = start.toISOString();
    const endIso = end.toISOString();
    this.logger.log(`Starting ingestion window ${startIso} to ${endIso}.`);
    const touchedDays = this.resolveTouchedDayLabels(start, end);

    for (const day of touchedDays) {
      this.logger.log(`Repairing full UTC day ${day} for window ${startIso} to ${endIso}.`);
      await this.ingestDay(day);
    }
  }

  private async saveDay(state: StreamState, summary: DailySummary): Promise<void> {
    const { day } = state;
    const dailyAssetStatsData: DailyAssetStatCreateRecord[] = summary.dailyAssetStats.map(
      (stat) => ({
        ...stat,
        volumeRaw: stat.volumeRaw.toString(),
      }),
    );
    const dailyStatData: DailyStatUpsertRecord = {
      ...summary.dailyStat,
      neoVolumeRaw: summary.dailyStat.neoVolumeRaw.toString(),
      gasVolumeRaw: summary.dailyStat.gasVolumeRaw.toString(),
    };

    await this.prisma.$transaction(
      async (tx) => {
        await tx.dailyTx.deleteMany({ where: { date: day } });
        await tx.dailyTransfer.deleteMany({ where: { date: day } });
        await tx.dailyAssetStat.deleteMany({ where: { date: day } });
        await tx.dailyMethodStat.deleteMany({ where: { date: day } });
        await tx.dailyContractStat.deleteMany({ where: { date: day } });
        await tx.dailyStat.deleteMany({ where: { date: day } });

        for (let i = 0; i < state.batchCount; i += 1) {
          const batch = deserialize(await readFile(join(state.directory, String(i))));
          await this.insertBatch(tx, batch);
        }
        await this.insertBatch(tx, state);

        if (dailyAssetStatsData.length > 0) {
          await tx.dailyAssetStat.createMany({ data: dailyAssetStatsData });
        }

        if (summary.dailyMethodStats.length > 0) {
          await tx.dailyMethodStat.createMany({ data: summary.dailyMethodStats });
        }

        if (summary.dailyContractStats.length > 0) {
          await tx.dailyContractStat.createMany({
            data: summary.dailyContractStats,
          });
        }

        await tx.dailyStat.upsert({
          where: { date: day },
          update: dailyStatData,
          create: dailyStatData,
        });

        if (state.lastProcessedBlock !== undefined) {
          const network = this.configService.get<string>('app.neoNetwork') ?? 'MainNet';

          await tx.ingestionCursor.upsert({
            where: { network },
            update: {
              lastProcessedBlock: state.lastProcessedBlock,
              lastProcessedTimestamp: state.lastProcessedTimestamp,
            },
            create: {
              network,
              lastProcessedBlock: state.lastProcessedBlock,
              lastProcessedTimestamp: state.lastProcessedTimestamp,
            },
          });
        }
      },
      { timeout: 120_000 },
    );
  }

  private async processTransactionBatch(
    transactions: NeoTransaction[],
    state: StreamState,
  ): Promise<void> {
    for (const transaction of transactions) {
      if (state.seenTxids.has(transaction.txid)) {
        continue;
      }
      state.seenTxids.add(transaction.txid);
      state.totalTxCount += 1;

      if (typeof transaction.blockIndex === 'number') {
        state.minBlockIndex =
          state.minBlockIndex === undefined
            ? transaction.blockIndex
            : Math.min(state.minBlockIndex, transaction.blockIndex);
        state.maxBlockIndex =
          state.maxBlockIndex === undefined
            ? transaction.blockIndex
            : Math.max(state.maxBlockIndex, transaction.blockIndex);
        state.lastProcessedBlock = transaction.blockIndex;
      }

      state.lastProcessedTimestamp = new Date(transaction.timestamp);

      const transfers = transaction.transfers ?? [];
      const transferCount = transfers.length;
      const classification = classifyTransaction(transaction);
      const primaryTransfer = classification.transfer;
      const normalizedFrom = normalizeAddress(primaryTransfer?.from);
      const normalizedTo = normalizeAddress(primaryTransfer?.to);
      const method = normalizeMethod(transaction.invocation?.method);
      const contract = normalizeContract(transaction.invocation?.contract);

      state.txBuffer.push({
        date: state.day,
        txid: transaction.txid,
        type: classification.type,
        from: normalizedFrom,
        to: normalizedTo,
        asset: normalizeAsset(primaryTransfer?.asset),
        amountRaw: this.toBigInt(primaryTransfer?.amount)?.toString(),
        transferCount,
        method,
        contract,
        timestamp: new Date(transaction.timestamp),
        blockIndex: transaction.blockIndex,
        rawJson: this.toJsonValue(transaction.raw),
      });

      if (state.txBuffer.length >= this.txBatchSize) {
        await this.stageBatch(state);
      }

      switch (classification.type) {
        case ClassifiedType.ORACLE: {
          state.oracleCount += 1;
          break;
        }
        case ClassifiedType.NORMAL_TRANSFER: {
          state.transfersCount += 1;
          break;
        }
        case ClassifiedType.GAS_CLAIM: {
          state.gasClaimsCount += 1;
          break;
        }
        default: {
          state.othersCount += 1;
          break;
        }
      }

      const assetsInTx = new Set<string>();

      for (let index = 0; index < transfers.length; index += 1) {
        const transfer = transfers[index];
        const asset = normalizeAsset(transfer.asset);
        const amountRaw = this.toBigInt(transfer.amount);
        if (!asset || amountRaw === null) {
          continue;
        }

        const from = normalizeAddress(transfer.from);
        const to = normalizeAddress(transfer.to);

        state.transferBuffer.push({
          date: state.day,
          txid: transaction.txid,
          transferIndex: index,
          asset,
          amountRaw: amountRaw.toString(),
          from,
          to,
        });
        state.totalTransfers += 1;
        assetsInTx.add(asset);

        if (state.transferBuffer.length >= this.transferBatchSize) {
          await this.stageBatch(state);
        }

        if (asset === 'NEO') {
          state.neoVolumeRaw += amountRaw;
        }

        if (asset === 'GAS') {
          state.gasVolumeRaw += amountRaw;
        }

        if (from && from !== '') {
          state.senders.add(from);
          state.addresses.add(from);
        }

        if (to && to !== '') {
          state.receivers.add(to);
          state.addresses.add(to);
        }

        const aggregate = state.assetMap.get(asset) ?? {
          transferCount: 0,
          txCount: 0,
          senders: new Set<string>(),
          receivers: new Set<string>(),
          volumeRaw: 0n,
        };
        aggregate.transferCount += 1;
        if (from && from !== '') {
          aggregate.senders.add(from);
        }
        if (to && to !== '') {
          aggregate.receivers.add(to);
        }
        aggregate.volumeRaw += amountRaw;
        state.assetMap.set(asset, aggregate);
      }

      for (const asset of assetsInTx) {
        const aggregate = state.assetMap.get(asset);
        if (!aggregate) {
          continue;
        }

        aggregate.txCount += 1;
      }

      if (method) {
        const existing = state.methodMap.get(method);
        if (existing) {
          existing.count += 1;
        } else {
          state.methodMap.set(method, { key: method, count: 1 });
        }
      }

      if (contract) {
        const existing = state.contractMap.get(contract);
        if (existing) {
          existing.count += 1;
        } else {
          state.contractMap.set(contract, { key: contract, count: 1 });
        }
      }
    }
  }

  private async stageBatch(state: StreamState): Promise<void> {
    const { txBuffer, transferBuffer } = state;
    await writeFile(
      join(state.directory, String(state.batchCount)),
      serialize({ txBuffer, transferBuffer }),
      { flag: 'wx', mode: 0o600 },
    );
    state.batchCount += 1;
    txBuffer.length = 0;
    transferBuffer.length = 0;
  }

  private async insertBatch(
    tx: IngestionPrismaClient,
    batch: Pick<StreamState, 'txBuffer' | 'transferBuffer'>,
  ): Promise<void> {
    if (batch.txBuffer.length) {
      await tx.dailyTx.createMany({ data: batch.txBuffer });
    }
    if (batch.transferBuffer.length) {
      await tx.dailyTransfer.createMany({ data: batch.transferBuffer });
    }
  }

  private logDayIngestionProgress(
    date: string,
    page: number,
    pageCursor: string | undefined,
    response: NeoPagedResponse,
    state: StreamState,
    blockRange?: BlockRange,
  ): void {
    const isComplete = !response.nextCursor;
    if (!isComplete && page !== 1 && page % 10 !== 0) {
      return;
    }
    const totalBlocks =
      blockRange && blockRange.start <= blockRange.end
        ? blockRange.end - blockRange.start + 1
        : undefined;
    const pageBlockStart =
      this.parseBlockIndex(pageCursor) ?? response.blockStart ?? blockRange?.start;
    const pageBlockEnd =
      response.lastBlockIndex ??
      state.lastProcessedBlock ??
      (isComplete ? blockRange?.end : undefined);
    const completedBlocks =
      blockRange &&
      pageBlockEnd !== undefined &&
      pageBlockEnd >= blockRange.start &&
      totalBlocks !== undefined
        ? Math.min(pageBlockEnd, blockRange.end) - blockRange.start + 1
        : undefined;
    const blockLabel =
      pageBlockStart !== undefined && pageBlockEnd !== undefined
        ? `${pageBlockStart}-${pageBlockEnd}`
        : 'unknown';
    const progressLabel =
      completedBlocks !== undefined && totalBlocks !== undefined && totalBlocks > 0
        ? `${completedBlocks}/${totalBlocks} blocks (${(
            (completedBlocks / totalBlocks) * 100
          ).toFixed(1)}%)`
        : 'progress pending';

    this.logger.log(
      `Ingestion progress for ${date}: page ${page}, blocks ${blockLabel}, +${response.transactions.length} tx, total ${state.totalTxCount} tx, ${progressLabel}.`,
    );
  }

  private parseBlockIndex(value?: string): number | undefined {
    if (!value) {
      return undefined;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      return undefined;
    }

    return parsed;
  }

  private toBigInt(value?: string): bigint | null {
    if (!value) {
      return null;
    }

    try {
      return BigInt(value);
    } catch (_error) {
      return null;
    }
  }

  private toJsonValue(value: unknown): Prisma.InputJsonValue {
    const serialized = this.serializeJsonValue(value, new WeakSet());
    if (serialized === null) {
      return {};
    }

    return serialized;
  }

  private serializeJsonValue(value: unknown, seen: WeakSet<object>): Prisma.InputJsonValue | null {
    if (value === null || value === undefined) {
      return null;
    }

    if (typeof value === 'string' || typeof value === 'boolean') {
      return value;
    }

    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        return null;
      }

      return value;
    }

    if (typeof value === 'bigint') {
      return value.toString();
    }

    if (value instanceof Date) {
      return value.toISOString();
    }

    if (Buffer.isBuffer(value)) {
      return `0x${value.toString('hex')}`;
    }

    if (value instanceof Uint8Array) {
      return `0x${Buffer.from(value).toString('hex')}`;
    }

    if (Array.isArray(value)) {
      const result: Array<Prisma.InputJsonValue | null> = [];
      for (const entry of value) {
        result.push(this.serializeJsonValue(entry, seen));
      }

      return result;
    }

    if (value instanceof Map) {
      const result: Array<Prisma.InputJsonValue | null> = [];
      for (const [key, mapValue] of value.entries()) {
        result.push([String(key), this.serializeJsonValue(mapValue, seen)]);
      }

      return result;
    }

    if (value instanceof Set) {
      const result: Array<Prisma.InputJsonValue | null> = [];
      for (const entry of value.values()) {
        result.push(this.serializeJsonValue(entry, seen));
      }

      return result;
    }

    if (typeof value !== 'object') {
      return String(value);
    }

    if (seen.has(value)) {
      return '[Circular]';
    }

    seen.add(value);
    const recordValue = value as Record<string, unknown>;
    const result: Record<string, Prisma.InputJsonValue | null> = {};
    for (const [key, entry] of Object.entries(recordValue)) {
      if (entry === undefined) {
        continue;
      }

      result[key] = this.serializeJsonValue(entry, seen);
    }
    seen.delete(value);

    return result;
  }

  private resolveBlockCount(
    blockRange: BlockRange | undefined,
    state: BlockIndexState | undefined,
  ): number {
    if (blockRange) {
      return Math.max(0, blockRange.end - blockRange.start + 1);
    }

    if (!state || state.minBlockIndex === undefined || state.maxBlockIndex === undefined) {
      return 0;
    }

    return Math.max(0, state.maxBlockIndex - state.minBlockIndex + 1);
  }

  private resolveTouchedDayLabels(start: Date, end: Date): string[] {
    const startTime = start.getTime();
    const endTime = end.getTime();
    if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime <= startTime) {
      return [formatDate(start, 'UTC')];
    }

    const startDay = parseDate(formatDate(start, 'UTC'));
    const inclusiveEnd = new Date(endTime - 1);
    const endDay = parseDate(formatDate(inclusiveEnd, 'UTC'));
    const days: string[] = [];

    for (
      let cursor = new Date(startDay);
      cursor <= endDay;
      cursor = new Date(cursor.getTime() + DAY_IN_MS)
    ) {
      days.push(formatDate(cursor, 'UTC'));
    }

    return days;
  }

  private async withDayLock<T>(date: string, callback: () => Promise<T>): Promise<T> {
    const lockKey = this.buildDayLockKey(date);
    const holder = randomUUID();
    const acquired = await this.tryAcquireDayLock(lockKey, holder);
    if (!acquired) {
      throw new IngestionBusyError(date);
    }

    try {
      return await callback();
    } finally {
      try {
        await this.releaseDayLock(lockKey, holder);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Failed to release ingestion lock for ${date} (${reason}).`);
      }
    }
  }

  private buildDayLockKey(date: string): string {
    const network = this.configService.get<string>('app.neoNetwork') ?? 'MainNet';

    return `${network}:${date}`;
  }

  private async tryAcquireDayLock(lockKey: string, holder: string): Promise<boolean> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + INGESTION_LOCK_TTL_MS);

    return this.prisma.$transaction(async (tx) => {
      await tx.ingestionLock.deleteMany({
        where: {
          lockKey,
          expiresAt: {
            lte: now,
          },
        },
      });

      const result = await tx.ingestionLock.createMany({
        data: [
          {
            lockKey,
            holder,
            expiresAt,
          },
        ],
        skipDuplicates: true,
      });

      return result.count === 1;
    });
  }

  private async releaseDayLock(lockKey: string, holder: string): Promise<void> {
    await this.prisma.ingestionLock.deleteMany({
      where: {
        lockKey,
        holder,
      },
    });
  }
}
