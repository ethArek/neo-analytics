import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../common/prisma.service';
import { NeoFSObjectStatsJob } from './neo-fs-object-stats.job';

describe('NeoFSObjectStatsJob', () => {
  const statusUrl = 'https://neofs.example.test/output.json';
  const config = new ConfigService({
    app: {
      databaseUrl: 'postgresql://localhost/test',
      neoFSStatusApiUrl: statusUrl,
    },
  });
  const prisma = new PrismaService(config);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  it('uses the timestamp and count of the reported MainNet sample', async () => {
    const observedAt = new Date('2026-01-09T23:59:00.123Z');
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      Response.json({
        time: observedAt.getTime() / 1000,
        objects: { mainnet: 135184, testnet: 100 },
      }),
    );
    jest.spyOn(prisma, '$transaction').mockImplementation(async (operation) => {
      if (typeof operation !== 'function') {
        throw new Error('Expected an interactive transaction');
      }

      return operation(prisma);
    });
    jest.spyOn(prisma, '$queryRaw').mockResolvedValue([]);
    const writeSpy = jest.spyOn(prisma, '$executeRaw').mockResolvedValue(1);

    await new NeoFSObjectStatsJob(config, prisma).collect();

    expect(fetchSpy).toHaveBeenCalledWith(statusUrl, expect.any(Object));
    expect(writeSpy).toHaveBeenNthCalledWith(
      1,
      expect.any(Array),
      '2026-01-09',
      observedAt,
      135184n,
    );
  });

  it('accepts observations slightly ahead of the local clock within skew tolerance', async () => {
    const observedAt = new Date(Date.now() + 10_000);
    jest.spyOn(global, 'fetch').mockResolvedValue(
      Response.json({
        time: observedAt.getTime() / 1000,
        objects: { mainnet: 135185 },
      }),
    );
    jest.spyOn(prisma, '$transaction').mockImplementation(async (operation) => {
      if (typeof operation !== 'function') {
        throw new Error('Expected an interactive transaction');
      }

      return operation(prisma);
    });
    jest.spyOn(prisma, '$queryRaw').mockResolvedValue([]);
    const writeSpy = jest.spyOn(prisma, '$executeRaw').mockResolvedValue(1);

    await new NeoFSObjectStatsJob(config, prisma).collect();

    expect(writeSpy).toHaveBeenCalled();
  });

  it.each([
    { time: 1768003140, objects: { mainnet: 'unknown' } },
    { time: 1768003140, objects: { mainnet: -1 } },
    { time: 'unknown', objects: { mainnet: 100 } },
    { time: 3e20, objects: { mainnet: 100 } },
    { time: Math.floor((Date.now() + 120_000) / 1000), objects: { mainnet: 100 } },
  ])('skips malformed observations', async (payload) => {
    jest.spyOn(global, 'fetch').mockResolvedValue(Response.json(payload));
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const transactionSpy = jest.spyOn(prisma, '$transaction');

    await new NeoFSObjectStatsJob(config, prisma).collect();

    expect(transactionSpy).not.toHaveBeenCalled();
  });
});
