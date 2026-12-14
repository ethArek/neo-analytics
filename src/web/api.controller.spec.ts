import { ConfigService } from '@nestjs/config';
import { IngestionBusyError } from '../ingestion/ingestion.service';
import { ApiController } from './api.controller';

class StatsServiceStub {
  async getRangeOrLatest(_from?: string, _to?: string) {
    return {
      stats: [
        {
          date: new Date('2026-03-01T00:00:00.000Z'),
          totalTxCount: 10,
          oracleCount: 1,
          transfersCount: 3,
          gasClaimsCount: 4,
          othersCount: 2,
          realUsageTotal: 6,
          totalTransfers: 5,
          uniqueSenders: 2,
          uniqueReceivers: 2,
          uniqueAddresses: 3,
          neoVolumeRaw: 100n,
          gasVolumeRaw: 200000000n,
          blockCount: 9,
        },
      ],
      range: {
        from: new Date('2026-03-01T00:00:00.000Z'),
        to: new Date('2026-03-01T00:00:00.000Z'),
      },
    };
  }

  async getUniqueAddressStatsRange(_from: string, _to: string) {
    return {
      uniqueSenders: 5,
      uniqueReceivers: 7,
      uniqueAddresses: 9,
    };
  }
}

class IngestionServiceStub {
  async ingestDay(_date: string): Promise<void> {}

  async rebuildDay(_date: string): Promise<void> {}

  async ingestWindow(_start: Date, _end: Date): Promise<void> {}
}

class NeoXHistoryServiceStub {
  async syncRecentHistory(): Promise<{
    availableFrom: string | null;
    availableTo: string | null;
    persistedDays: number;
  }> {
    return {
      availableFrom: '2026-03-01',
      availableTo: '2026-04-10',
      persistedDays: 41,
    };
  }
}

describe('ApiController', () => {
  it('serializes transactions excluding GAS claims in summary totals', async () => {
    const controller = Reflect.construct(ApiController, [
      new StatsServiceStub(),
      new IngestionServiceStub(),
      new NeoXHistoryServiceStub(),
      new ConfigService({
        app: {
          adminToken: 'secret',
        },
      }),
    ]) as ApiController;

    const result = await controller.summary('2026-03-01', '2026-03-01');

    expect(result).toMatchObject({
      range: {
        from: '2026-03-01',
        to: '2026-03-01',
      },
      totals: {
        totalTxCount: 10,
        gasClaimsCount: 4,
        oracleCount: 1,
        transactionsExcludingGasClaims: 6,
        uniqueSenders: 5,
        uniqueReceivers: 7,
        uniqueAddresses: 9,
      },
    });
    expect(Object.prototype.hasOwnProperty.call(result.totals ?? {}, 'realUsageTotal')).toBe(false);
  });

  it('rejects invalid summary date ranges', async () => {
    const controller = Reflect.construct(ApiController, [
      new StatsServiceStub(),
      new IngestionServiceStub(),
      new NeoXHistoryServiceStub(),
      new ConfigService({
        app: {
          adminToken: 'secret',
        },
      }),
    ]) as ApiController;

    await expect(controller.summary('2026-02-30', '2026-03-01')).rejects.toThrow(
      'Invalid "from" date. Expected YYYY-MM-DD.',
    );
  });

  it('rejects manual ingestion when unauthorized', async () => {
    const controller = Reflect.construct(ApiController, [
      new StatsServiceStub(),
      new IngestionServiceStub(),
      new NeoXHistoryServiceStub(),
      new ConfigService({
        app: {
          adminToken: 'secret',
        },
      }),
    ]) as ApiController;

    const result = await controller.runJob('2026-03-01', 'wrong');

    expect(result).toEqual({
      status: 'error',
      message: 'Unauthorized',
    });
  });

  it('returns a busy error when a day lock is already held', async () => {
    const ingestionService = new IngestionServiceStub();
    const controller = Reflect.construct(ApiController, [
      new StatsServiceStub(),
      ingestionService,
      new NeoXHistoryServiceStub(),
      new ConfigService({
        app: {
          adminToken: 'secret',
        },
      }),
    ]) as ApiController;
    jest
      .spyOn(ingestionService, 'ingestDay')
      .mockRejectedValue(new IngestionBusyError('2026-03-01'));

    const result = await controller.runJob('2026-03-01', 'secret');

    expect(result).toEqual({
      status: 'error',
      message: 'Ingestion already running for 2026-03-01.',
      date: '2026-03-01',
    });
  });

  it('syncs Neo X history when authorized', async () => {
    const neoXHistoryService = new NeoXHistoryServiceStub();
    const controller = Reflect.construct(ApiController, [
      new StatsServiceStub(),
      new IngestionServiceStub(),
      neoXHistoryService,
      new ConfigService({
        app: {
          adminToken: 'secret',
        },
      }),
    ]) as ApiController;
    const syncSpy = jest.spyOn(neoXHistoryService, 'syncRecentHistory').mockResolvedValue({
      availableFrom: '2026-03-01',
      availableTo: '2026-04-10',
      persistedDays: 41,
    });

    const result = await controller.syncNeoXHistory('secret');

    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      status: 'ok',
      availableFrom: '2026-03-01',
      availableTo: '2026-04-10',
      persistedDays: 41,
    });
  });

  it('rejects Neo X history sync when unauthorized', async () => {
    const controller = Reflect.construct(ApiController, [
      new StatsServiceStub(),
      new IngestionServiceStub(),
      new NeoXHistoryServiceStub(),
      new ConfigService({
        app: {
          adminToken: 'secret',
        },
      }),
    ]) as ApiController;

    const result = await controller.syncNeoXHistory('wrong');

    expect(result).toEqual({
      status: 'error',
      message: 'Unauthorized',
    });
  });

  it('serializes NeoFS live snapshot and filtered daily object history', async () => {
    const neoFSServiceStub = {
      getDashboardData: jest.fn().mockResolvedValue({
        snapshot: {
          observedAt: new Date('2026-12-14T20:20:04.248Z'),
          status: 'Healthy',
          objectCount: 149294n,
          containerCount: 344,
          containersSizeBytes: 647569636634,
          capacityGiB: 95858,
          networkEpoch: 45205,
          networkMapVersion: 15,
          epochDurationSec: 3600,
          storageNodeCount: 5,
          storageNodeLocations: [{ location: 'Falkenstein', count: 1 }],
        },
        history: [
          {
            date: '2026-12-13',
            observedAt: '2026-12-13T23:55:00.000Z',
            reportedObjectCount: 149000n,
            reportedObjectCountChange: null,
          },
          {
            date: '2026-12-14',
            observedAt: '2026-12-14T20:20:04.248Z',
            reportedObjectCount: 149294n,
            reportedObjectCountChange: 294n,
          },
        ],
      }),
    };
    const controller = Reflect.construct(ApiController, [
      new StatsServiceStub(),
      new IngestionServiceStub(),
      new NeoXHistoryServiceStub(),
      new ConfigService({
        app: {
          adminToken: 'secret',
        },
      }),
      neoFSServiceStub,
    ]) as ApiController;

    const result = await controller.neoFS('2026-12-14', '2026-12-14');

    expect(result).toEqual({
      snapshot: {
        observedAt: '2026-12-14T20:20:04.248Z',
        status: 'Healthy',
        objectCount: '149294',
        containerCount: 344,
        containersSizeBytes: 647569636634,
        capacityGiB: 95858,
        networkEpoch: 45205,
        networkMapVersion: 15,
        epochDurationSec: 3600,
        storageNodeCount: 5,
        storageNodeLocations: [{ location: 'Falkenstein', count: 1 }],
      },
      range: {
        from: '2026-12-14',
        to: '2026-12-14',
      },
      history: [
        {
          date: '2026-12-14',
          observedAt: '2026-12-14T20:20:04.248Z',
          reportedObjectCount: '149294',
          reportedObjectCountChange: '294',
        },
      ],
    });
  });
});
