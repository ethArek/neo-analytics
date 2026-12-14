import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import type { StatsService } from '../stats/stats.service';
import type { AssetMetadataService } from './asset-metadata.service';
import type { MarketPricesService } from './market-prices.service';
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
    dashboardHistory: Awaited<ReturnType<NeoXHistoryService['getDashboardHistory']>>;
    recentTransactions?: Awaited<ReturnType<NeoXService['getRecentTransactions']>>;
    topTokens?: Awaited<ReturnType<NeoXService['getTopTokens']>>;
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
      getDashboardHistory: jest.fn().mockResolvedValue(overrides.dashboardHistory),
    } as unknown as NeoXHistoryService;
    const neoXService = {
      getRecentTransactions: jest.fn().mockResolvedValue(overrides.recentTransactions ?? []),
      getTopTokens: jest.fn().mockResolvedValue(overrides.topTokens ?? []),
    } as unknown as NeoXService;

    return new WebController(
      {} as StatsService,
      configService,
      {} as AssetMetadataService,
      marketPricesService,
      neoXHistoryService,
      neoXService,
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
});
