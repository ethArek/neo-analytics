import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../common/prisma.service';
import { NeoFSService } from './neo-fs.service';

describe('NeoFSService', () => {
  const statusUrl = 'https://neofs.example.test/output.json';
  const createConfigService = () =>
    new ConfigService({
      app: {
        neoFSStatusApiUrl: statusUrl,
      },
    });

  const createPrismaStub = () => {
    return {
      neoFSDailyObjectStat: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn().mockImplementation(async (operation) => {
        return operation({
          $queryRaw: jest.fn().mockResolvedValue([]),
          $executeRaw: jest.fn().mockResolvedValue(1),
        });
      }),
    } as unknown as PrismaService;
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('normalizes NeoFS MainNet live snapshot and aggregates MainNet node locations', async () => {
    const observedAt = new Date('2026-12-14T20:20:04.248Z');
    const prisma = createPrismaStub();
    const service = new NeoFSService(createConfigService(), prisma);
    jest.spyOn(global, 'fetch').mockResolvedValue(
      Response.json({
        status: { mainnet: 'Healthy', testnet: 'Healthy' },
        network_epoch: { mainnet: 45205, testnet: 34946 },
        network_map_version: { mainnet: 15, testnet: 12 },
        network_settings: { mainnet: { epoch_duration: 3600 } },
        containers: { mainnet: 344, testnet: 313 },
        objects: { mainnet: 149294, testnet: 18052 },
        containers_size: { mainnet: 647569636634, testnet: 38048532848 },
        capacity: { mainnet: 95858, testnet: 208 },
        time: observedAt.getTime() / 1000,
        node_map: [
          {
            location: 'Falkenstein',
            nodes: [{ net: 'main', value: 2 }],
          },
          {
            location: 'Beauharnois',
            nodes: [
              { net: 'main', value: 1 },
              { net: 'test', value: 3 },
            ],
          },
          {
            location: 'Singapore',
            nodes: [{ net: 'test', value: 2 }],
          },
        ],
      }),
    );

    const snapshot = await service.getLiveSnapshot();

    expect(snapshot).toEqual({
      observedAt,
      status: 'Healthy',
      objectCount: 149294n,
      containerCount: 344,
      containersSizeBytes: 647569636634,
      capacityGiB: 95858,
      networkEpoch: 45205,
      networkMapVersion: 15,
      epochDurationSec: 3600,
      storageNodeCount: 3,
      storageNodeLocations: [
        { location: 'Falkenstein', count: 2 },
        { location: 'Beauharnois', count: 1 },
      ],
    });
  });

  it('does not cache failed live fetches and falls back to persisted history', async () => {
    const prisma = createPrismaStub();
    (prisma.neoFSDailyObjectStat.findMany as jest.Mock).mockResolvedValue([
      {
        date: new Date('2026-12-13T00:00:00.000Z'),
        observedAt: new Date('2026-12-13T23:55:00.000Z'),
        reportedObjectCount: 149000n,
        reportedObjectCountChange: 120n,
      },
    ]);
    const service = new NeoFSService(createConfigService(), prisma);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response('error', { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({
          time: new Date('2026-12-14T20:20:00.000Z').getTime() / 1000,
          objects: { mainnet: 149294 },
        }),
      );

    const first = await service.getDashboardData();
    const second = await service.getLiveSnapshot();

    expect(first.snapshot).toBeNull();
    expect(first.history).toEqual([
      {
        date: '2026-12-13',
        observedAt: '2026-12-13T23:55:00.000Z',
        reportedObjectCount: 149000n,
        reportedObjectCountChange: 120n,
      },
    ]);
    expect(second?.objectCount).toBe(149294n);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
