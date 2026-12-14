import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import type { StatsService } from '../stats/stats.service';
import type { AssetMetadataService } from './asset-metadata.service';
import type { MarketPricesService } from './market-prices.service';
import type { NeoFSService } from './neo-fs.service';
import type { NeoXHistoryService } from './neo-x-history.service';
import type { NeoXService } from './neo-x.service';
import { WebController } from './web.controller';

const extractPageData = (html: string): Record<string, unknown> => {
  const match = html.match(/window\.__PAGE_DATA__\s*=\s*([^\n]+);/);
  if (!match) {
    throw new Error('Could not find __PAGE_DATA__ payload in rendered HTML');
  }

  return JSON.parse(match[1]) as Record<string, unknown>;
};

describe('WebController (Neo X)', () => {
  const createController = (overrides: {
    dashboardHistory?: Awaited<ReturnType<NeoXHistoryService['getDashboardHistory']>>;
    recentTransactions?: Awaited<ReturnType<NeoXService['getRecentTransactions']>>;
    topTokens?: Awaited<ReturnType<NeoXService['getTopTokens']>>;
    neoFSData?: Awaited<ReturnType<NeoFSService['getDashboardData']>>;
  }) => {
    const configService = new ConfigService({
      app: {
        neoXExplorerApiUrl: 'https://xexplorer.neo.org/api/v2',
      },
    });
    const marketPricesService = {
      getMarketPrices: jest.fn().mockResolvedValue({
        neo: { price: null, change24h: null, tone: 'neutral' },
        gas: { price: null, change24h: null, tone: 'neutral' },
      }),
    } as unknown as MarketPricesService;
    const neoXHistoryService = {
      getDashboardHistory: jest
        .fn()
        .mockResolvedValue(
          overrides.dashboardHistory ?? { networkStats: null, transactionChart: [] },
        ),
    } as unknown as NeoXHistoryService;
    const neoXService = {
      getRecentTransactions: jest.fn().mockResolvedValue(overrides.recentTransactions ?? []),
      getTopTokens: jest.fn().mockResolvedValue(overrides.topTokens ?? []),
    } as unknown as NeoXService;
    const neoFSService = {
      getDashboardData: jest
        .fn()
        .mockResolvedValue(overrides.neoFSData ?? { snapshot: null, history: [] }),
    } as unknown as NeoFSService;

    return new WebController(
      {} as StatsService,
      configService,
      {} as AssetMetadataService,
      marketPricesService,
      neoXHistoryService,
      neoXService,
      neoFSService,
    );
  };

  const createResponseMock = () => {
    let sentHtml = '';
    const res = {
      setHeader: jest.fn(),
      send: jest.fn((html: string) => {
        sentHtml = html;
        return res;
      }),
    } as unknown as Response;

    return {
      res,
      getHtml: () => sentHtml,
    };
  };

  it('computes coveredDays, daily average, and calendar-window rolling average accurately with date gaps', async () => {
    const controller = createController({
      dashboardHistory: {
        networkStats: {
          averageBlockTimeMs: 9051,
          averageGasPriceGwei: 52.94,
          gasUsedToday: '83947679',
          totalAddresses: 180447,
          totalBlocks: 8596839,
          totalTransactions: 763845,
          transactionsToday: 768,
        },
        transactionChart: [
          { date: '2026-12-01', txCount: 100 },
          { date: '2026-12-05', txCount: 300 },
          { date: '2026-12-13', txCount: 500 },
        ],
      },
      recentTransactions: [
        {
          hash: '0xabc123',
          timestamp: '2026-12-14T19:46:45.000000Z',
          status: 'ok',
          method: 'setPrice',
          from: {
            hash: '0xfrom',
            name: null,
            isContract: false,
            isVerified: false,
          },
          to: {
            hash: '0xto',
            name: 'PriceFeed',
            isContract: true,
            isVerified: true,
          },
          feeWei: '2007086400000000',
          gasUsed: '38013',
          valueWei: '0',
          txTypes: ['contract_call'],
        },
      ],
    });
    const { res, getHtml } = createResponseMock();

    await controller.neoX(res, '2026-12-01', '2026-12-13');

    const pageData = extractPageData(getHtml());
    const summaryCards = pageData.summaryCards as Array<{
      label: string;
      value: string;
      detail?: string;
    }>;
    const chartData = pageData.chartData as {
      labels: string[];
      series: {
        transactions: number[];
        rollingAverage: number[];
        cumulativeTransactions: number[];
      };
    };
    const recentTransactions = pageData.recentTransactions as Array<{
      feeLabel: string;
      typeLabel: string;
    }>;

    expect(summaryCards[0]).toMatchObject({
      label: 'Transactions in range',
      value: '900',
      detail: '3 of 13 days covered',
    });
    expect(summaryCards[1]).toMatchObject({
      label: 'Average per day',
      value: '300',
      detail: 'Across 3 covered days',
    });
    // 2026-12-01 window [Nov 25..Dec 1] => avg(100) = 100
    // 2026-12-05 window [Nov 29..Dec 5] => avg(100, 300) = 200
    // 2026-12-13 window [Dec 7..Dec 13] => avg(500) = 500 (Dec 1 & Dec 5 are >6 days earlier)
    expect(chartData.series.rollingAverage).toEqual([100, 200, 500]);
    expect(recentTransactions[0]).toMatchObject({
      feeLabel: '0.002007 GAS',
      typeLabel: 'Contract Call',
    });
  });

  it('uses preceding history before rangeFrom when calculating the 7-day rolling average', async () => {
    const controller = createController({
      dashboardHistory: {
        networkStats: null,
        transactionChart: [
          { date: '2026-12-08', txCount: 100 },
          { date: '2026-12-09', txCount: 200 },
          { date: '2026-12-10', txCount: 300 },
        ],
      },
    });
    const { res, getHtml } = createResponseMock();

    await controller.neoX(res, '2026-12-10', '2026-12-10');

    const pageData = extractPageData(getHtml());
    const chartData = pageData.chartData as {
      labels: string[];
      series: {
        transactions: number[];
        rollingAverage: number[];
        cumulativeTransactions: number[];
      };
    };

    expect(chartData.labels).toEqual(['2026-12-10']);
    expect(chartData.series.transactions).toEqual([300]);
    expect(chartData.series.rollingAverage).toEqual([200]);
    expect(chartData.series.cumulativeTransactions).toEqual([300]);
  });

  it('renders NeoFS summary cards, charts, daily history, and binary capacity units', async () => {
    const controller = createController({
      neoFSData: {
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
          storageNodeLocations: [
            { location: 'Beauharnois', count: 1 },
            { location: 'Falkenstein', count: 1 },
          ],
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
      },
    });
    const { res, getHtml } = createResponseMock();

    await controller.neoFS(res);

    const pageData = extractPageData(getHtml());
    const summaryCards = pageData.summaryCards as Array<{
      label: string;
      value: string;
      detail?: string;
    }>;
    const chartData = pageData.chartData as {
      labels: string[];
      series: { objectCount: number[]; objectCountChange: Array<number | null> };
    };
    const dailyHistory = pageData.dailyHistory as Array<{
      dateLabel: string;
      objectCountLabel: string;
      changeLabel: string;
      changeTone: string;
      observedAtLabel: string;
    }>;

    expect(pageData.status).toBe('ready');
    expect(summaryCards[0]).toMatchObject({
      label: 'MainNet objects',
      value: '149,294',
      detail: '2026-12-14 20:20:04 UTC',
    });
    expect(summaryCards[1]).toMatchObject({
      label: 'Daily object change',
      value: '+294',
      detail: '2026-12-14',
    });
    expect(summaryCards[2]).toMatchObject({
      label: 'Net change in range',
      value: '+294',
      detail: '2026-12-13 to 2026-12-14',
    });
    expect(summaryCards).toHaveLength(9);
    expect(summaryCards[4]).toMatchObject({
      label: 'Used capacity',
      value: '603.1 GiB',
      detail: '0.63% of 93.61 TiB total',
    });
    expect(summaryCards[5]).toMatchObject({
      label: 'Total capacity',
      value: '93.61 TiB',
      detail: '95,858 GiB across storage nodes',
    });
    expect(summaryCards[6]).toMatchObject({
      label: 'Network status',
      value: 'Healthy',
      detail: 'MainNet status feed',
    });
    expect(summaryCards[7]).toMatchObject({
      label: 'Current epoch',
      value: '45,205',
      detail: 'Map v15 · 60m epochs',
    });
    expect(chartData).toEqual({
      labels: ['2026-12-13', '2026-12-14'],
      series: {
        objectCount: [149000, 149294],
        objectCountChange: [null, 294],
      },
    });
    expect(dailyHistory[0]).toEqual({
      dateLabel: '2026-12-14',
      objectCountLabel: '149,294',
      changeLabel: '+294',
      changeTone: 'positive',
      observedAtLabel: '2026-12-14 20:20:04 UTC',
    });
  });
});
