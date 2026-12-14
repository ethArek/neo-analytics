import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TtlCache } from '../common/cache.utils';
import { getConfigUrl } from '../common/config.utils';
import { fetchWithTimeout } from '../common/fetch.utils';
import { PrismaService } from '../common/prisma.service';
import { formatDate } from '../ingestion/date-utils';
import type {
  NeoFSDailyObjectPoint,
  NeoFSDashboardData,
  NeoFSLiveSnapshot,
  NeoFSNodeLocation,
} from './neo-fs.service.types';

const LIVE_SNAPSHOT_CACHE_TTL_MS = 30 * 1000;
const MAX_CLOCK_SKEW_MS = 60_000;

type CachedValue<T> = {
  value: T;
  cacheable: boolean;
};

@Injectable()
export class NeoFSService {
  private readonly logger = new Logger(NeoFSService.name);
  private readonly requestTimeoutMs = 8000;
  private readonly snapshotCache = new TtlCache<NeoFSLiveSnapshot | null>();

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async getLiveSnapshot(): Promise<NeoFSLiveSnapshot | null> {
    return this.getCachedValue(
      this.snapshotCache,
      async () => {
        const url = getConfigUrl(this.configService, 'app.neoFSStatusApiUrl');
        if (!url) {
          return {
            value: null,
            cacheable: false,
          };
        }

        try {
          const payload = await fetchWithTimeout<unknown>(url, this.requestTimeoutMs, {
            cache: 'no-store',
            headers: {
              'Cache-Control': 'no-cache',
              Pragma: 'no-cache',
            },
          });
          const normalized = this.normalizeLiveSnapshot(payload);
          if (!normalized) {
            return {
              value: null,
              cacheable: false,
            };
          }

          return {
            value: normalized,
            cacheable: true,
          };
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          this.logger.warn(
            `Failed to load NeoFS live status (${reason}). Continuing with persisted history.`,
          );

          return {
            value: null,
            cacheable: false,
          };
        }
      },
      LIVE_SNAPSHOT_CACHE_TTL_MS,
    );
  }

  async getDashboardData(): Promise<NeoFSDashboardData> {
    const snapshot = await this.getLiveSnapshot();
    if (snapshot) {
      try {
        await this.persistSnapshot(snapshot.observedAt, snapshot.objectCount);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Failed to persist NeoFS snapshot (${reason}).`);
      }
    }

    const history = await this.getDailyHistory();

    return {
      snapshot,
      history,
    };
  }

  async getDailyHistory(): Promise<NeoFSDailyObjectPoint[]> {
    try {
      const rows = await this.prisma.neoFSDailyObjectStat.findMany({
        orderBy: { date: 'asc' },
      });

      return rows.map((row) => ({
        date: formatDate(row.date, 'UTC'),
        observedAt: row.observedAt.toISOString(),
        reportedObjectCount: row.reportedObjectCount,
        reportedObjectCountChange: row.reportedObjectCountChange,
      }));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to load persisted NeoFS history (${reason}).`);

      return [];
    }
  }

  private async persistSnapshot(observedAt: Date, count: bigint): Promise<void> {
    const date = formatDate(observedAt, 'UTC');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('NeoFSDailyObjectStat'))::text`;
      const updated = await tx.$executeRaw`
        INSERT INTO "NeoFSDailyObjectStat" ("date", "observedAt", "reportedObjectCount")
        VALUES (${date}::date, ${observedAt}, ${count})
        ON CONFLICT ("date") DO UPDATE
        SET "observedAt" = EXCLUDED."observedAt",
            "reportedObjectCount" = EXCLUDED."reportedObjectCount"
        WHERE "NeoFSDailyObjectStat"."observedAt" < EXCLUDED."observedAt"
      `;
      if (updated === 0) {
        return;
      }

      await tx.$executeRaw`
        UPDATE "NeoFSDailyObjectStat" AS daily
        SET "reportedObjectCountChange" = daily."reportedObjectCount" - (
          SELECT previous."reportedObjectCount"
          FROM "NeoFSDailyObjectStat" AS previous
          WHERE previous."date" = daily."date" - 1
        )
        WHERE daily."date" = ${date}::date OR daily."date" = ${date}::date + 1
      `;
    });
  }

  private normalizeLiveSnapshot(payload: unknown): NeoFSLiveSnapshot | null {
    const root = this.asRecord(payload);
    if (!root) {
      return null;
    }

    const timestamp = root.time;
    const objects = this.asRecord(root.objects);
    const objectCount = objects?.mainnet;
    if (
      typeof timestamp !== 'number' ||
      typeof objectCount !== 'number' ||
      !Number.isSafeInteger(objectCount) ||
      objectCount < 0
    ) {
      return null;
    }

    const observedAt = new Date(timestamp * 1000);
    if (!(observedAt.getTime() > 0 && observedAt.getTime() <= Date.now() + MAX_CLOCK_SKEW_MS)) {
      return null;
    }

    const status = this.asRecord(root.status);
    const containers = this.asRecord(root.containers);
    const containersSize = this.asRecord(root.containers_size);
    const capacity = this.asRecord(root.capacity);
    const networkEpoch = this.asRecord(root.network_epoch);
    const networkMapVersion = this.asRecord(root.network_map_version);
    const networkSettings = this.asRecord(this.asRecord(root.network_settings)?.mainnet);
    const storageNodeLocations = this.parseMainNetNodeLocations(root.node_map);
    const storageNodeCount =
      storageNodeLocations.length > 0
        ? storageNodeLocations.reduce((total, entry) => total + entry.count, 0)
        : null;

    return {
      observedAt,
      status: this.parseString(status?.mainnet),
      objectCount: BigInt(objectCount),
      containerCount: this.parseNonNegativeInteger(containers?.mainnet),
      containersSizeBytes: this.parseNonNegativeNumber(containersSize?.mainnet),
      capacityGiB: this.parseNonNegativeNumber(capacity?.mainnet),
      networkEpoch: this.parseNonNegativeInteger(networkEpoch?.mainnet),
      networkMapVersion: this.parseNonNegativeInteger(networkMapVersion?.mainnet),
      epochDurationSec: this.parsePositiveInteger(networkSettings?.epoch_duration),
      storageNodeCount,
      storageNodeLocations,
    };
  }

  private parseMainNetNodeLocations(value: unknown): NeoFSNodeLocation[] {
    if (!Array.isArray(value)) {
      return [];
    }

    const countsByLocation = new Map<string, number>();
    for (const item of value) {
      const row = this.asRecord(item);
      const location = this.parseString(row?.location);
      const nodes = Array.isArray(row?.nodes) ? row.nodes : [];
      if (!location || nodes.length === 0) {
        continue;
      }

      let mainCount = 0;
      for (const node of nodes) {
        const nodeRecord = this.asRecord(node);
        const net = this.parseString(nodeRecord?.net)?.toLowerCase();
        const nodeValue = this.parsePositiveInteger(nodeRecord?.value);
        if (net === 'main' && nodeValue !== null) {
          mainCount += nodeValue;
        }
      }

      if (mainCount > 0) {
        countsByLocation.set(location, (countsByLocation.get(location) ?? 0) + mainCount);
      }
    }

    return Array.from(countsByLocation.entries())
      .map(([location, count]) => ({ location, count }))
      .sort((left, right) => {
        if (right.count !== left.count) {
          return right.count - left.count;
        }

        return left.location.localeCompare(right.location);
      });
  }

  private async getCachedValue<T>(
    cache: TtlCache<T>,
    loader: () => Promise<CachedValue<T>>,
    ttlMs: number,
  ): Promise<T> {
    const cached = cache.get();
    if (cached.kind === 'hit') {
      return cached.value;
    }

    const existingPromise = cache.getPromise();
    if (existingPromise) {
      return existingPromise;
    }

    const request = (async () => {
      const result = await loader();
      if (result.cacheable) {
        cache.set(result.value, ttlMs);
      }

      return result.value;
    })();
    cache.setPromise(request);

    try {
      return await request;
    } finally {
      cache.setPromise(null);
    }
  }

  private asRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }

    return value as Record<string, unknown>;
  }

  private parseString(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }

    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }

    return trimmed;
  }

  private parseNonNegativeNumber(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return null;
    }

    return value;
  }

  private parseNonNegativeInteger(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      return null;
    }

    return value;
  }

  private parsePositiveInteger(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
      return null;
    }

    return value;
  }
}
