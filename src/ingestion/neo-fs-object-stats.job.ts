import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { getConfigUrl } from '../common/config.utils';
import { fetchJsonWithTimeout } from '../common/fetch.utils';
import { PrismaService } from '../common/prisma.service';
import { formatDate } from './date-utils';

const MAX_CLOCK_SKEW_MS = 60_000;

type NeoFSStatus = {
  time?: unknown;
  objects?: { mainnet?: unknown };
};

@Injectable()
export class NeoFSObjectStatsJob {
  private readonly logger = new Logger(NeoFSObjectStatsJob.name);

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @Cron('55 * * * *', { timeZone: 'UTC', waitForCompletion: true })
  async collect(): Promise<void> {
    const url = getConfigUrl(this.configService, 'app.neoFSStatusApiUrl');
    if (!url) {
      return;
    }

    try {
      const status = await fetchJsonWithTimeout<NeoFSStatus | null>(url);
      const timestamp = status?.time;
      const count = status?.objects?.mainnet;
      if (
        typeof timestamp !== 'number' ||
        typeof count !== 'number' ||
        !Number.isSafeInteger(count) ||
        count < 0
      ) {
        throw new Error('NeoFS Status did not provide a valid MainNet object count');
      }

      const observedAt = new Date(timestamp * 1000);
      if (!(observedAt.getTime() > 0 && observedAt.getTime() <= Date.now() + MAX_CLOCK_SKEW_MS)) {
        throw new Error('NeoFS Status did not provide a valid observation time');
      }

      await this.persist(observedAt, BigInt(count));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to collect NeoFS object counts (${reason}).`);
    }
  }

  private async persist(observedAt: Date, count: bigint): Promise<void> {
    const date = formatDate(observedAt, 'UTC');
    await this.prisma.$transaction(async (tx) => {
      // Serialize the snapshot and changes to adjacent days across app instances.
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
}
