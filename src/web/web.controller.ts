import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Optional,
  Param,
  Query,
  Redirect,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { getConfigUrl } from '../common/config.utils';
import { normalizeAsset } from '../common/normalize.utils';
import {
  countInclusiveDays,
  formatDate,
  normalizeIsoDate,
  parseDate,
  validateOptionalDateRange,
  yesterdayInTimeZone,
} from '../ingestion/date-utils';
import { StatsService } from '../stats/stats.service';
import { formatNumber, formatUnits, toNumber } from '../stats/stats.utils';
import { getAddressLabel } from './address-labels';
import { AssetMetadataService } from './asset-metadata.service';
import { MarketPricesService } from './market-prices.service';
import { NeoFSService } from './neo-fs.service';
import type { NeoFSDailyObjectPoint, NeoFSLiveSnapshot } from './neo-fs.service.types';
import { NeoXHistoryService } from './neo-x-history.service';
import { DEFAULT_NEO_X_RECENT_TRANSACTIONS_LIMIT, NeoXService } from './neo-x.service';
import type { NeoXNetworkStats } from './neo-x.service.types';
import { renderReactPage } from './react-view';
import type { StatTotals } from './web.controller.types';

type ResolvedNeoXRange = {
  status: 'ready' | 'partial' | 'empty' | 'invalid' | 'unavailable';
  requestedFrom: string | null;
  requestedTo: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
};

@ApiExcludeController()
@Controller()
export class WebController {
  private readonly dayPageSizeOptions = [25, 50, 100, 200];
  private readonly defaultDayPageSize = 50;
  private readonly maxDayPageSize = 200;
  private readonly millisecondsPerDay = 24 * 60 * 60 * 1000;

  constructor(
    @Inject(StatsService) private readonly statsService: StatsService,
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(AssetMetadataService)
    private readonly assetMetadataService: AssetMetadataService,
    @Inject(MarketPricesService)
    private readonly marketPricesService: MarketPricesService,
    @Inject(NeoXHistoryService)
    private readonly neoXHistoryService: NeoXHistoryService,
    @Inject(NeoXService) private readonly neoXService: NeoXService,
    @Optional() @Inject(NeoFSService) private readonly neoFSService?: NeoFSService,
  ) {}

  @Get('/favicon.ico')
  @Redirect('/favicon.svg', 302)
  favicon() {}

  @Get('/')
  @Redirect('/dashboard', 302)
  root() {}

  @Get('/faq')
  async faq(@Res() res: Response) {
    const marketPrices = await this.getMarketPrices();

    return res.send(
      renderReactPage({
        title: 'Neo Analytics - FAQ',
        page: 'faq',
        data: {
          marketPrices,
          nav: {
            faq: true,
          },
        },
      }),
    );
  }

  @Get('/special-thanks')
  async specialThanks(@Res() res: Response) {
    const marketPrices = await this.getMarketPrices();

    return res.send(
      renderReactPage({
        title: 'Neo Analytics - Special thanks',
        page: 'special-thanks',
        data: {
          marketPrices,
          nav: {
            specialThanks: true,
          },
        },
      }),
    );
  }

  @Get('/dashboard')
  async dashboard(@Res() res: Response, @Query('from') from?: string, @Query('to') to?: string) {
    this.assertValidDateRange(from, to);
    const [{ stats, range }, marketPrices] = await Promise.all([
      this.statsService.getRangeOrLatest(from, to, 30),
      this.getMarketPrices(),
    ]);
    const labeledStats = stats.map((stat) => ({
      ...stat,
      dateLabel: formatDate(stat.date),
    }));
    const totals = stats[stats.length - 1] ?? this.emptyTotals();

    if (!range) {
      return res.send(
        renderReactPage({
          title: 'Neo Analytics',
          page: 'dashboard',
          data: {
            marketPrices,
            nav: {
              dashboard: true,
            },
            totals: this.formatTotals(totals),
            chartData: this.buildChartData(labeledStats, []),
            rangeLabel: 'No data available',
            rangeFrom: '',
            rangeTo: '',
            topSenders: [],
            topReceivers: [],
            assetBreakdown: [],
          },
        }),
      );
    }

    const rangeFrom = formatDate(range.from);
    const rangeTo = formatDate(range.to);
    const [assetStats, topSenders, topReceivers] = await Promise.all([
      this.statsService.getAssetStatsRange(rangeFrom, rangeTo),
      this.statsService.getTopAddresses(rangeFrom, rangeTo, 'from', 6),
      this.statsService.getTopAddresses(rangeFrom, rangeTo, 'to', 6),
    ]);
    const [assetLabelMap, assetDecimalsMap] = await Promise.all([
      this.buildAssetLabelMap(assetStats.map((asset) => asset.asset)),
      this.buildAssetDecimalsMap(assetStats.map((asset) => asset.asset)),
    ]);
    const labeledAssetStats = assetStats.map((asset) => ({
      ...asset,
      assetLabel: this.normalizeAssetLabel(assetLabelMap.get(asset.asset), asset.asset),
    }));
    const assetBreakdown = [...labeledAssetStats]
      .sort((a, b) => b.transferCount - a.transferCount)
      .slice(0, 10)
      .map((asset) => ({
        assetLabel: this.normalizeAssetLabel(asset.assetLabel, asset.asset),
        assetHref: this.buildAssetHref(asset.asset, rangeFrom, rangeTo),
        transferCount: formatNumber(asset.transferCount),
        volumeLabel: this.formatAmount(
          asset.asset,
          asset.volumeRaw,
          this.getAssetDecimals(asset.asset, assetDecimalsMap),
        ),
      }));
    const chartData = this.buildChartData(labeledStats, labeledAssetStats);

    return res.send(
      renderReactPage({
        title: 'Neo Analytics',
        page: 'dashboard',
        data: {
          marketPrices,
          nav: {
            dashboard: true,
          },
          totals: this.formatTotals(totals),
          chartData,
          rangeLabel: `${rangeFrom} to ${rangeTo}`,
          rangeFrom,
          rangeTo,
          topSenders: topSenders.map((entry) => ({
            address: entry.address,
            shortAddress: this.shortenAddress(entry.address),
            addressLabel: getAddressLabel(entry.address),
            transferCount: formatNumber(entry.transferCount),
          })),
          topReceivers: topReceivers.map((entry) => ({
            address: entry.address,
            shortAddress: this.shortenAddress(entry.address),
            addressLabel: getAddressLabel(entry.address),
            transferCount: formatNumber(entry.transferCount),
          })),
          assetBreakdown,
        },
      }),
    );
  }

  @Get('/neo-x')
  async neoX(@Res() res: Response, @Query('from') from?: string, @Query('to') to?: string) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    const [marketPrices, dashboardHistory, recentTransactions, topTokens] = await Promise.all([
      this.getMarketPrices(),
      this.neoXHistoryService.getDashboardHistory(),
      this.neoXService.getRecentTransactions(DEFAULT_NEO_X_RECENT_TRANSACTIONS_LIMIT),
      this.neoXService.getTopTokens(20),
    ]);
    const networkStats = dashboardHistory.networkStats;
    const transactionChart = dashboardHistory.transactionChart;
    const availableFrom = transactionChart[0]?.date ?? '';
    const availableTo = transactionChart[transactionChart.length - 1]?.date ?? '';
    const range = this.resolveNeoXRange({
      requestedFrom: from,
      requestedTo: to,
      availableFrom,
      availableTo,
      fallbackDays: 30,
    });
    const neoXRangeFrom = range.effectiveFrom;
    const neoXRangeTo = range.effectiveTo;
    const filteredTransactionChart =
      neoXRangeFrom && neoXRangeTo
        ? transactionChart.filter((point) => {
            return point.date >= neoXRangeFrom && point.date <= neoXRangeTo;
          })
        : [];
    const hasExplorerData = Boolean(networkStats) || transactionChart.length > 0;
    const hasVisibleTransactionHistory =
      filteredTransactionChart.length > 0 || transactionChart.length === 0;
    const status =
      range.status === 'invalid'
        ? 'error'
        : !hasExplorerData
          ? 'error'
          : range.status === 'empty' || !hasVisibleTransactionHistory
            ? 'empty'
            : 'ready';
    const message =
      range.status === 'invalid'
        ? 'Choose a valid date range. "From" must be on or before "To".'
        : !hasExplorerData
          ? 'Neo X explorer data is temporarily unavailable.'
          : range.status === 'empty' || !hasVisibleTransactionHistory
            ? 'No Neo X transaction history is available for the selected range yet.'
            : null;
    const summaryCards = this.buildNeoXSummaryCards(
      filteredTransactionChart,
      networkStats,
      neoXRangeFrom,
      neoXRangeTo,
      availableTo,
    );
    const chartData =
      filteredTransactionChart.length > 0
        ? this.buildNeoXChartData(filteredTransactionChart, transactionChart)
        : null;
    const rangeFrom = range.requestedFrom ?? neoXRangeFrom ?? '';
    const rangeTo = range.requestedTo ?? neoXRangeTo ?? rangeFrom;

    return res.send(
      renderReactPage({
        title: 'Neo Analytics - Neo X',
        page: 'neo-x',
        data: {
          marketPrices,
          nav: {
            neoX: true,
          },
          status,
          message,
          rangeLabel:
            this.buildNeoXRangeLabel(neoXRangeFrom, neoXRangeTo) ??
            this.buildNeoXRangeLabel(range.requestedFrom, range.requestedTo) ??
            'Live explorer snapshot',
          rangeFrom,
          rangeTo,
          availableRangeLabel: this.buildNeoXRangeLabel(availableFrom, availableTo),
          summaryCards,
          chartData,
          recentTransactions: recentTransactions.map((transaction) => ({
            hash: transaction.hash,
            shortHash: this.shortenAddress(transaction.hash),
            timestampLabel:
              this.formatNeoXTimestamp(transaction.timestamp) ?? transaction.timestamp,
            methodLabel: this.formatNeoXMethodLabel(transaction.method),
            statusLabel: this.formatNeoXStatusLabel(transaction.status),
            fromLabel: this.formatNeoXAddressLabel(transaction.from),
            fromMeta: transaction.from?.hash ?? '-',
            fromHref: this.buildNeoXExplorerAddressHref(transaction.from?.hash),
            toLabel: this.formatNeoXAddressLabel(transaction.to),
            toMeta: transaction.to?.hash ?? '-',
            toHref: this.buildNeoXExplorerAddressHref(transaction.to?.hash),
            feeLabel: this.formatNeoXNativeAmount(transaction.feeWei),
            typeLabel: this.formatNeoXTypeLabel(transaction.txTypes),
          })),
          topTokens: topTokens.map((token) => ({
            address: token.address,
            shortAddress: this.shortenAddress(token.address),
            symbol: token.symbol,
            name: token.name,
            holdersLabel: token.holders === null ? '-' : formatNumber(token.holders),
            totalSupplyLabel: this.formatNeoXTokenSupply(token.totalSupply, token.decimals),
            typeLabel: token.type ?? 'Token',
          })),
        },
      }),
    );
  }

  @Get('/neo-fs')
  async neoFS(@Res() res: Response, @Query('from') from?: string, @Query('to') to?: string) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    const [marketPrices, dashboardData] = await Promise.all([
      this.getMarketPrices(),
      this.neoFSService
        ? this.neoFSService.getDashboardData()
        : Promise.resolve({ snapshot: null, history: [] }),
    ]);
    const snapshot = dashboardData.snapshot;
    const history = dashboardData.history;
    const availableFrom = history[0]?.date ?? '';
    const availableTo = history[history.length - 1]?.date ?? '';
    const range = this.resolveNeoXRange({
      requestedFrom: from,
      requestedTo: to,
      availableFrom,
      availableTo,
      fallbackDays: 30,
    });
    const neoFSRangeFrom = range.effectiveFrom;
    const neoFSRangeTo = range.effectiveTo;
    const filteredHistory =
      neoFSRangeFrom && neoFSRangeTo
        ? history.filter((point) => point.date >= neoFSRangeFrom && point.date <= neoFSRangeTo)
        : [];
    const hasNeoFSData = Boolean(snapshot) || history.length > 0;
    const hasVisibleHistory = filteredHistory.length > 0 || history.length === 0;
    const status =
      range.status === 'invalid'
        ? 'error'
        : !hasNeoFSData
          ? 'error'
          : range.status === 'empty' || !hasVisibleHistory
            ? 'empty'
            : 'ready';
    const message =
      range.status === 'invalid'
        ? 'Choose a valid date range. "From" must be on or before "To".'
        : !hasNeoFSData
          ? 'NeoFS status data is temporarily unavailable.'
          : range.status === 'empty' || !hasVisibleHistory
            ? 'No NeoFS daily snapshots are available for the selected range yet.'
            : null;
    const summaryCards = this.buildNeoFSSummaryCards(filteredHistory, history, snapshot);
    const chartData = filteredHistory.length > 0 ? this.buildNeoFSChartData(filteredHistory) : null;
    const rangeFrom = range.requestedFrom ?? neoFSRangeFrom ?? '';
    const rangeTo = range.requestedTo ?? neoFSRangeTo ?? rangeFrom;

    return res.send(
      renderReactPage({
        title: 'Neo Analytics - NeoFS',
        page: 'neo-fs',
        data: {
          marketPrices,
          nav: {
            neoFS: true,
          },
          status,
          message,
          rangeLabel:
            this.buildNeoXRangeLabel(neoFSRangeFrom, neoFSRangeTo) ??
            this.buildNeoXRangeLabel(range.requestedFrom, range.requestedTo) ??
            'Live status snapshot',
          rangeFrom,
          rangeTo,
          availableRangeLabel: this.buildNeoXRangeLabel(availableFrom, availableTo),
          summaryCards,
          chartData,
          dailyHistory: [...filteredHistory].reverse().map((point) => ({
            dateLabel: point.date,
            objectCountLabel: this.formatBigIntCount(point.reportedObjectCount),
            changeLabel: this.formatSignedBigInt(point.reportedObjectCountChange),
            changeTone: this.resolveSignedBigIntTone(point.reportedObjectCountChange),
            observedAtLabel: this.formatNeoXTimestamp(point.observedAt) ?? point.observedAt,
          })),
          nodeLocations: (snapshot?.storageNodeLocations ?? []).map((entry) => ({
            location: entry.location,
            nodeCountLabel: `${formatNumber(entry.count)} node${entry.count === 1 ? '' : 's'}`,
          })),
        },
      }),
    );
  }

  @Get('/days')
  async days(@Res() res: Response, @Query('from') from?: string, @Query('to') to?: string) {
    this.assertValidDateRange(from, to);
    const [{ stats, range }, marketPrices] = await Promise.all([
      this.statsService.getRangeOrLatest(from, to, 90),
      this.getMarketPrices(),
    ]);
    const labeledStats = stats.map((stat) => ({
      dateLabel: formatDate(stat.date),
      totalTxCountLabel: formatNumber(stat.totalTxCount),
      oracleCountLabel: formatNumber(stat.oracleCount),
      transfersCountLabel: formatNumber(stat.transfersCount),
      gasClaimsCountLabel: formatNumber(stat.gasClaimsCount),
      othersCountLabel: formatNumber(stat.othersCount),
      transactionsExcludingGasClaimsLabel: formatNumber(stat.realUsageTotal),
    }));

    if (!range) {
      return res.send(
        renderReactPage({
          title: 'Neo Analytics - Daily table',
          page: 'days',
          data: {
            marketPrices,
            nav: {
              dashboard: true,
            },
            stats: labeledStats,
            rangeLabel: 'No data available',
            rangeFrom: '',
            rangeTo: '',
          },
        }),
      );
    }

    const rangeFrom = formatDate(range.from);
    const rangeTo = formatDate(range.to);

    return res.send(
      renderReactPage({
        title: 'Neo Analytics - Daily table',
        page: 'days',
        data: {
          marketPrices,
          nav: {
            dashboard: true,
          },
          stats: labeledStats,
          rangeLabel: `${rangeFrom} to ${rangeTo}`,
          rangeFrom,
          rangeTo,
        },
      }),
    );
  }

  @Get('/asset/:asset')
  async asset(
    @Res() res: Response,
    @Param('asset') asset: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    this.assertValidDateRange(from, to);
    const normalizedAsset = normalizeAsset(asset) ?? asset.trim();
    const [{ range }, marketPrices] = await Promise.all([
      this.statsService.getRangeOrLatest(from, to, 30),
      this.getMarketPrices(),
    ]);
    const { label: assetLabel, decimals: assetDecimals } =
      await this.assetMetadataService.getAssetMetadata(normalizedAsset);
    const rangeFrom = range ? formatDate(range.from) : '';
    const rangeTo = range ? formatDate(range.to) : '';
    const rangeLabel = range ? `${rangeFrom} to ${rangeTo}` : 'No data available';

    if (!range) {
      return res.send(
        renderReactPage({
          title: `Neo Analytics - ${assetLabel}`,
          page: 'asset',
          data: {
            marketPrices,
            nav: {
              dashboard: true,
            },
            assetLabel,
            assetId: normalizedAsset,
            rangeLabel,
            rangeFrom,
            rangeTo,
            summary: null,
            typeBreakdown: [],
            dailyActivity: [],
            topSenders: [],
            topReceivers: [],
            recentTransactions: [],
          },
        }),
      );
    }

    const [
      assetDailyStats,
      uniqueAddressStats,
      typeBreakdown,
      topSenders,
      topReceivers,
      recentTransactions,
    ] = await Promise.all([
      this.statsService.getAssetDailyStatsRange(normalizedAsset, rangeFrom, rangeTo),
      this.statsService.getAssetUniqueAddressStatsRange(normalizedAsset, rangeFrom, rangeTo),
      this.statsService.getAssetTransactionTypeBreakdownRange(normalizedAsset, rangeFrom, rangeTo),
      this.statsService.getTopAssetAddresses(normalizedAsset, rangeFrom, rangeTo, 'from', 6),
      this.statsService.getTopAssetAddresses(normalizedAsset, rangeFrom, rangeTo, 'to', 6),
      this.statsService.getRecentAssetTransactionsRange(normalizedAsset, rangeFrom, rangeTo, 12),
    ]);
    const totalTransferCount = assetDailyStats.reduce(
      (total, stat) => total + stat.transferCount,
      0,
    );
    const totalTxCount = assetDailyStats.reduce((total, stat) => total + stat.txCount, 0);
    const totalVolumeRaw = assetDailyStats.reduce((total, stat) => total + stat.volumeRaw, 0n);
    const typeCountByType = new Map(typeBreakdown.map((entry) => [entry.type, entry.txCount]));
    const transferCount = typeCountByType.get('NORMAL_TRANSFER') ?? 0;
    const oracleCount = typeCountByType.get('ORACLE') ?? 0;
    const gasClaimCount = typeCountByType.get('GAS_CLAIM') ?? 0;
    const ignoredCount = typeCountByType.get('IGNORED') ?? 0;
    const remainingCount = Math.max(0, totalTxCount - transferCount);
    const hasAssetActivity =
      totalTransferCount > 0 ||
      totalTxCount > 0 ||
      uniqueAddressStats.uniqueAddresses > 0 ||
      recentTransactions.length > 0;

    return res.send(
      renderReactPage({
        title: `Neo Analytics - ${assetLabel}`,
        page: 'asset',
        data: {
          marketPrices,
          nav: {
            dashboard: true,
          },
          assetLabel,
          assetId: normalizedAsset,
          rangeLabel,
          rangeFrom,
          rangeTo,
          summary: hasAssetActivity
            ? {
                volumeLabel: this.formatAmount(normalizedAsset, totalVolumeRaw, assetDecimals),
                transferCount: formatNumber(totalTransferCount),
                txCount: formatNumber(totalTxCount),
                activeAddresses: formatNumber(uniqueAddressStats.uniqueAddresses),
                uniqueSenders: formatNumber(uniqueAddressStats.uniqueSenders),
                uniqueReceivers: formatNumber(uniqueAddressStats.uniqueReceivers),
                transfersCount: formatNumber(transferCount),
                otherCount: formatNumber(remainingCount),
                transferShare: this.formatPercentValue(transferCount, totalTxCount),
                oracleCount: formatNumber(oracleCount),
                gasClaimsCount: formatNumber(gasClaimCount),
                ignoredCount: formatNumber(ignoredCount),
              }
            : null,
          typeBreakdown: typeBreakdown.map((entry) => ({
            key: entry.type,
            label: this.formatTransactionTypeLabel(entry.type),
            count: formatNumber(entry.txCount),
            share: this.formatPercentValue(entry.txCount, totalTxCount),
          })),
          dailyActivity: assetDailyStats.map((stat) => {
            const dateLabel = formatDate(stat.date, 'UTC');

            return {
              dateLabel,
              dayHref: this.buildDayHref(dateLabel),
              transferCount: formatNumber(stat.transferCount),
              txCount: formatNumber(stat.txCount),
              uniqueSenders: formatNumber(stat.uniqueSenders),
              uniqueReceivers: formatNumber(stat.uniqueReceivers),
              volumeLabel: this.formatAmount(normalizedAsset, stat.volumeRaw, assetDecimals),
            };
          }),
          topSenders: topSenders.map((entry) => ({
            address: entry.address,
            shortAddress: this.shortenAddress(entry.address),
            addressLabel: getAddressLabel(entry.address),
            transferCount: formatNumber(entry.transferCount),
            volumeLabel: this.formatAmount(normalizedAsset, entry.volumeRaw, assetDecimals),
          })),
          topReceivers: topReceivers.map((entry) => ({
            address: entry.address,
            shortAddress: this.shortenAddress(entry.address),
            addressLabel: getAddressLabel(entry.address),
            transferCount: formatNumber(entry.transferCount),
            volumeLabel: this.formatAmount(normalizedAsset, entry.volumeRaw, assetDecimals),
          })),
          recentTransactions: recentTransactions.map((transaction) => {
            const dayLabel = formatDate(transaction.date, 'UTC');

            return {
              txid: transaction.txid,
              shortTxid: this.shortenAddress(transaction.txid),
              timestampLabel: this.formatTimestampLabel(transaction.timestamp),
              dayLabel,
              dayHref: this.buildDayHref(dayLabel),
              type: this.formatTransactionTypeLabel(transaction.type),
              amountLabel: this.formatAmount(normalizedAsset, transaction.amountRaw, assetDecimals),
              transferCount: formatNumber(transaction.transferCount),
              method: transaction.method,
            };
          }),
        },
      }),
    );
  }

  @Get('/day/:date')
  async day(
    @Res() res: Response,
    @Param('date') date: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const requestedPage = this.parsePositiveInt(page, 1);
    const requestedPageSize = this.resolveDayPageSize(pageSize);
    const [{ stat, transactions, assetStats, pagination }, marketPrices] = await Promise.all([
      this.statsService.getDayDetails(date, {
        page: requestedPage,
        pageSize: requestedPageSize,
      }),
      this.getMarketPrices(),
    ]);
    const dayAssets = [
      ...assetStats.map((asset) => asset.asset),
      ...transactions.map((transaction) => transaction.asset),
    ];
    const [assetLabelMap, assetDecimalsMap] = await Promise.all([
      this.buildAssetLabelMap(dayAssets),
      this.buildAssetDecimalsMap(dayAssets),
    ]);

    const formattedTransactions = transactions.map((tx) => ({
      txid: tx.txid,
      timestampLabel: new Date(tx.timestamp).toISOString(),
      shortTxid: this.shortenAddress(tx.txid),
      type: this.formatTransactionTypeLabel(tx.type),
      assetLabel: this.getAssetLabel(tx.asset, assetLabelMap),
      amountLabel: this.formatAmount(
        tx.asset,
        tx.amountRaw ?? 0n,
        this.getAssetDecimals(tx.asset, assetDecimalsMap),
      ),
      from: tx.from,
      to: tx.to,
      method: tx.method,
    }));

    return res.send(
      renderReactPage({
        title: `Neo Analytics - ${date}`,
        page: 'day',
        data: {
          marketPrices,
          nav: {
            dashboard: true,
          },
          date,
          stat: stat ? this.formatStat(stat) : null,
          transactions: formattedTransactions,
          pagination: {
            ...pagination,
            pageSizeOptions: this.dayPageSizeOptions,
          },
          assetStats: assetStats.map((asset) => ({
            assetLabel: this.getAssetLabel(asset.asset, assetLabelMap),
            assetHref: this.buildAssetHref(asset.asset, date, date),
            transferCount: asset.transferCount,
            volumeLabel: this.formatAmount(
              asset.asset,
              asset.volumeRaw,
              this.getAssetDecimals(asset.asset, assetDecimalsMap),
            ),
          })),
        },
      }),
    );
  }

  private resolveNeoXRange(params: {
    requestedFrom?: string;
    requestedTo?: string;
    availableFrom?: string;
    availableTo?: string;
    fallbackDays: number;
  }): ResolvedNeoXRange {
    const availableFrom = normalizeIsoDate(params.availableFrom);
    const availableTo = normalizeIsoDate(params.availableTo);
    const requestedFrom = normalizeIsoDate(params.requestedFrom);
    const requestedTo = normalizeIsoDate(params.requestedTo);
    if (!availableFrom || !availableTo) {
      return {
        status: 'unavailable',
        requestedFrom,
        requestedTo,
        effectiveFrom: null,
        effectiveTo: null,
      };
    }

    const fallbackTo = availableTo;
    const tentativeFallbackFrom = this.shiftIsoDate(fallbackTo, -(params.fallbackDays - 1));
    const fallbackFrom =
      tentativeFallbackFrom < availableFrom ? availableFrom : tentativeFallbackFrom;
    const normalizedFrom = requestedFrom ?? fallbackFrom;
    const normalizedTo = requestedTo ?? fallbackTo;
    if (normalizedFrom > normalizedTo) {
      return {
        status: 'invalid',
        requestedFrom: normalizedFrom,
        requestedTo: normalizedTo,
        effectiveFrom: null,
        effectiveTo: null,
      };
    }

    const effectiveFrom = normalizedFrom < availableFrom ? availableFrom : normalizedFrom;
    const effectiveTo = normalizedTo > availableTo ? availableTo : normalizedTo;
    if (effectiveFrom > effectiveTo) {
      return {
        status: 'empty',
        requestedFrom: normalizedFrom,
        requestedTo: normalizedTo,
        effectiveFrom: null,
        effectiveTo: null,
      };
    }

    return {
      status:
        effectiveFrom !== normalizedFrom || effectiveTo !== normalizedTo ? 'partial' : 'ready',
      requestedFrom: normalizedFrom,
      requestedTo: normalizedTo,
      effectiveFrom,
      effectiveTo,
    };
  }

  private buildNeoXSummaryCards(
    points: Array<{
      date: string;
      txCount: number;
    }>,
    networkStats: NeoXNetworkStats | null,
    rangeFrom: string | null,
    rangeTo: string | null,
    latestAvailableDay: string,
  ) {
    const totalTransactions = points.reduce((total, point) => total + point.txCount, 0);
    const coveredDays = points.length;
    const selectedDays = countInclusiveDays(rangeFrom, rangeTo);
    const hasMissingDays = coveredDays > 0 && selectedDays > coveredDays;
    const averageTransactions =
      coveredDays > 0 ? Math.round((totalTransactions / coveredDays) * 100) / 100 : null;
    const peakDay = points.reduce<{ date: string; txCount: number } | null>((current, point) => {
      if (!current || point.txCount > current.txCount) {
        return point;
      }

      return current;
    }, null);

    return [
      {
        label: 'Transactions in range',
        value: points.length > 0 ? formatNumber(totalTransactions) : '-',
        detail:
          coveredDays > 0
            ? hasMissingDays
              ? `${formatNumber(coveredDays)} of ${formatNumber(selectedDays)} days covered`
              : `${formatNumber(coveredDays)} day${coveredDays === 1 ? '' : 's'} covered`
            : 'No transaction history for this range',
        accent: true,
      },
      {
        label: 'Average per day',
        value:
          averageTransactions === null ? '-' : this.formatNeoXCompactNumber(averageTransactions),
        detail:
          coveredDays > 0
            ? hasMissingDays
              ? `Across ${formatNumber(coveredDays)} covered day${coveredDays === 1 ? '' : 's'}`
              : `Across ${formatNumber(coveredDays)} selected day${coveredDays === 1 ? '' : 's'}`
            : 'Waiting for range activity',
      },
      {
        label: 'Peak day',
        value: peakDay ? formatNumber(peakDay.txCount) : '-',
        detail: peakDay ? peakDay.date : 'No peak day in this range',
      },
      {
        label: 'Transactions today',
        value:
          networkStats?.transactionsToday === null || networkStats?.transactionsToday === undefined
            ? '-'
            : formatNumber(networkStats.transactionsToday),
        detail: latestAvailableDay || 'Explorer snapshot',
      },
      {
        label: 'Total addresses',
        value:
          networkStats?.totalAddresses === null || networkStats?.totalAddresses === undefined
            ? '-'
            : formatNumber(networkStats.totalAddresses),
        detail: 'Explorer-reported network total',
      },
      {
        label: 'Total blocks',
        value:
          networkStats?.totalBlocks === null || networkStats?.totalBlocks === undefined
            ? '-'
            : formatNumber(networkStats.totalBlocks),
        detail: 'Explorer-reported network total',
      },
      {
        label: 'Average block time',
        value: this.formatNeoXDuration(networkStats?.averageBlockTimeMs ?? null),
        detail: 'Recent explorer average',
      },
      {
        label: 'Average gas price',
        value: this.formatNeoXGasPrice(networkStats?.averageGasPriceGwei ?? null),
        detail: 'Explorer-reported average',
      },
      {
        label: 'Gas used today',
        value: this.formatNeoXIntegerValue(networkStats?.gasUsedToday ?? null),
        detail: latestAvailableDay || 'Latest UTC day',
      },
    ];
  }

  private buildNeoXChartData(
    points: Array<{ date: string; txCount: number }>,
    allPoints: Array<{ date: string; txCount: number }> = points,
  ) {
    const labels = points.map((point) => point.date);
    const transactions = points.map((point) => point.txCount);
    const txCountByDate = new Map(allPoints.map((point) => [point.date, point.txCount]));
    const rollingAverage = points.map((point) => {
      let sum = 0;
      let count = 0;
      for (let offset = 6; offset >= 0; offset -= 1) {
        const windowDate = this.shiftIsoDate(point.date, -offset);
        const windowValue = txCountByDate.get(windowDate);
        if (windowValue !== undefined) {
          sum += windowValue;
          count += 1;
        }
      }

      return count > 0 ? Math.round(sum / count) : 0;
    });
    let runningTotal = 0;
    const cumulativeTransactions = transactions.map((value) => {
      runningTotal += value;

      return runningTotal;
    });

    return {
      labels,
      series: {
        transactions,
        rollingAverage,
        cumulativeTransactions,
      },
    };
  }

  private buildNeoFSSummaryCards(
    filteredHistory: NeoFSDailyObjectPoint[],
    allHistory: NeoFSDailyObjectPoint[],
    snapshot: NeoFSLiveSnapshot | null,
  ) {
    const latestPoint = allHistory[allHistory.length - 1] ?? null;
    const currentObjectCount = snapshot?.objectCount ?? latestPoint?.reportedObjectCount ?? null;
    const observedDetail = snapshot
      ? (this.formatNeoXTimestamp(snapshot.observedAt.toISOString()) ?? 'Live status snapshot')
      : (latestPoint?.date ?? 'Waiting for status sample');
    const latestChange = latestPoint?.reportedObjectCountChange ?? null;
    const firstRangePoint = filteredHistory[0] ?? null;
    const lastRangePoint = filteredHistory[filteredHistory.length - 1] ?? null;
    const rangeNetChange =
      filteredHistory.length >= 2 && firstRangePoint && lastRangePoint
        ? lastRangePoint.reportedObjectCount - firstRangePoint.reportedObjectCount
        : null;
    const epochParts: string[] = [];
    if (snapshot?.networkMapVersion !== null && snapshot?.networkMapVersion !== undefined) {
      epochParts.push(`Map v${formatNumber(snapshot.networkMapVersion)}`);
    }
    if (snapshot?.epochDurationSec !== null && snapshot?.epochDurationSec !== undefined) {
      const minutes = Math.round(snapshot.epochDurationSec / 60);
      epochParts.push(`${formatNumber(minutes)}m epochs`);
    }
    const totalCapacityBytes =
      snapshot?.capacityGiB !== null && snapshot?.capacityGiB !== undefined
        ? snapshot.capacityGiB * 1024 ** 3
        : null;

    return [
      {
        label: 'MainNet objects',
        value: this.formatBigIntCount(currentObjectCount),
        detail: observedDetail,
        accent: true,
      },
      {
        label: 'Daily object change',
        value: this.formatSignedBigInt(latestChange),
        detail:
          latestChange !== null && latestPoint ? latestPoint.date : 'Needs previous UTC day sample',
      },
      {
        label: 'Net change in range',
        value: this.formatSignedBigInt(rangeNetChange),
        detail:
          rangeNetChange !== null && firstRangePoint && lastRangePoint
            ? `${firstRangePoint.date} to ${lastRangePoint.date}`
            : 'Needs at least 2 days in range',
      },
      {
        label: 'Containers',
        value:
          snapshot?.containerCount === null || snapshot?.containerCount === undefined
            ? '-'
            : formatNumber(snapshot.containerCount),
        detail: 'Active MainNet containers',
      },
      {
        label: 'Used capacity',
        value: this.formatBinaryBytes(snapshot?.containersSizeBytes ?? null),
        detail: this.formatNeoFSCapacityDetail(
          snapshot?.containersSizeBytes ?? null,
          snapshot?.capacityGiB ?? null,
        ),
      },
      {
        label: 'Total capacity',
        value: this.formatBinaryBytes(totalCapacityBytes),
        detail:
          snapshot?.capacityGiB !== null && snapshot?.capacityGiB !== undefined
            ? `${formatNumber(snapshot.capacityGiB)} GiB across storage nodes`
            : 'Sum of all MainNet storage nodes',
      },
      {
        label: 'Network status',
        value: snapshot?.status ?? '-',
        detail: 'MainNet status feed',
      },
      {
        label: 'Current epoch',
        value:
          snapshot?.networkEpoch === null || snapshot?.networkEpoch === undefined
            ? '-'
            : formatNumber(snapshot.networkEpoch),
        detail: epochParts.length > 0 ? epochParts.join(' · ') : 'MainNet consensus epoch',
      },
      {
        label: 'Storage nodes',
        value:
          snapshot?.storageNodeCount === null || snapshot?.storageNodeCount === undefined
            ? '-'
            : formatNumber(snapshot.storageNodeCount),
        detail:
          snapshot && snapshot.storageNodeLocations.length > 0
            ? `Across ${formatNumber(snapshot.storageNodeLocations.length)} MainNet location${
                snapshot.storageNodeLocations.length === 1 ? '' : 's'
              }`
            : 'MainNet node map',
      },
    ];
  }

  private buildNeoFSChartData(points: NeoFSDailyObjectPoint[]) {
    return {
      labels: points.map((point) => point.date),
      series: {
        objectCount: points.map((point) => Number(point.reportedObjectCount)),
        objectCountChange: points.map((point) =>
          point.reportedObjectCountChange === null ? null : Number(point.reportedObjectCountChange),
        ),
      },
    };
  }

  private formatBigIntCount(value: bigint | null): string {
    if (value === null) {
      return '-';
    }

    return new Intl.NumberFormat('en-US').format(value);
  }

  private formatSignedBigInt(value: bigint | null): string {
    if (value === null) {
      return '-';
    }

    if (value === 0n) {
      return '0';
    }

    const formatted = new Intl.NumberFormat('en-US').format(value);
    if (value > 0n) {
      return `+${formatted}`;
    }

    return formatted;
  }

  private resolveSignedBigIntTone(value: bigint | null): 'positive' | 'negative' | 'neutral' {
    if (value === null || value === 0n) {
      return 'neutral';
    }

    return value > 0n ? 'positive' : 'negative';
  }

  private formatBinaryBytes(bytes: number | null): string {
    if (bytes === null || !Number.isFinite(bytes) || bytes < 0) {
      return '-';
    }

    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
      value /= 1024;
      unitIndex += 1;
    }

    const decimals = unitIndex === 0 ? 0 : value >= 100 ? 1 : 2;

    return `${value.toFixed(decimals)} ${units[unitIndex]}`;
  }

  private formatNeoFSCapacityDetail(usedBytes: number | null, capacityGiB: number | null): string {
    if (capacityGiB === null || !Number.isFinite(capacityGiB) || capacityGiB <= 0) {
      return 'MainNet payload size (all replicas)';
    }

    const totalBytes = capacityGiB * 1024 ** 3;
    const totalLabel = this.formatBinaryBytes(totalBytes);
    if (usedBytes === null || !Number.isFinite(usedBytes) || usedBytes < 0) {
      return `Total capacity ${totalLabel}`;
    }

    const utilizationPercent = (usedBytes / totalBytes) * 100;

    return `${utilizationPercent.toFixed(2)}% of ${totalLabel} total`;
  }

  private buildNeoXRangeLabel(from?: string | null, to?: string | null): string | null {
    const normalizedFrom = normalizeIsoDate(from);
    const normalizedTo = normalizeIsoDate(to);
    if (!normalizedFrom || !normalizedTo) {
      return null;
    }

    return `${normalizedFrom} to ${normalizedTo}`;
  }

  private assertValidDateRange(from?: string, to?: string): void {
    try {
      validateOptionalDateRange(from, to);
    } catch (error) {
      if (error instanceof RangeError) {
        throw new BadRequestException(error.message);
      }

      throw error;
    }
  }

  private formatNeoXTimestamp(value?: string | null): string | null {
    if (!value) {
      return null;
    }

    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }

    return parsed
      .toISOString()
      .replace('T', ' ')
      .replace(/\.\d{3}Z$/, ' UTC');
  }

  private formatNeoXMethodLabel(value?: string | null): string {
    if (!value) {
      return 'Contract interaction';
    }

    return value;
  }

  private formatNeoXStatusLabel(value: string): string {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'ok' || normalized === 'success') {
      return 'Success';
    }

    if (normalized === 'error' || normalized === 'failed') {
      return 'Failed';
    }

    return value;
  }

  private formatNeoXTypeLabel(values: string[]): string {
    if (values.length === 0) {
      return 'General';
    }

    return values
      .slice(0, 2)
      .map((value) => value.replace(/[_-]+/g, ' '))
      .map((value) => value.replace(/\b\w/g, (match) => match.toUpperCase()))
      .join(', ');
  }

  private formatNeoXAddressLabel(
    value:
      | {
          hash: string;
          name: string | null;
        }
      | null
      | undefined,
  ): string {
    if (!value) {
      return '-';
    }

    return value.name ?? this.shortenAddress(value.hash);
  }

  private buildNeoXExplorerAddressHref(value?: string | null): string | null {
    if (!value) {
      return null;
    }

    const baseUrl = this.getNeoXExplorerBaseUrl();
    if (!baseUrl) {
      return null;
    }

    return `${baseUrl}/address/${encodeURIComponent(value)}`;
  }

  private getNeoXExplorerBaseUrl(): string | null {
    const apiUrl = getConfigUrl(this.configService, 'app.neoXExplorerApiUrl');
    if (!apiUrl) {
      return null;
    }

    if (apiUrl.endsWith('/api/v2')) {
      return apiUrl.slice(0, -'/api/v2'.length);
    }

    const apiMarkerIndex = apiUrl.indexOf('/api/');
    if (apiMarkerIndex >= 0) {
      return apiUrl.slice(0, apiMarkerIndex);
    }

    return apiUrl;
  }

  private formatNeoXDuration(value: number | null): string {
    if (value === null || !Number.isFinite(value) || value <= 0) {
      return '-';
    }

    const seconds = value >= 1000 ? value / 1000 : value;

    return `${seconds.toFixed(seconds >= 10 ? 1 : 2)} s`;
  }

  private formatNeoXGasPrice(value: number | null): string {
    if (value === null || !Number.isFinite(value) || value <= 0) {
      return '-';
    }

    return `${value.toFixed(value >= 10 ? 2 : 3)} Gwei`;
  }

  private formatNeoXIntegerValue(value: string | null): string {
    if (!value) {
      return '-';
    }

    try {
      return new Intl.NumberFormat('en-US').format(BigInt(value));
    } catch (_error) {
      return value;
    }
  }

  private formatNeoXNativeAmount(value: string | null): string {
    if (!value) {
      return '-';
    }

    try {
      const raw = formatUnits(BigInt(value), 18);

      return `${this.formatNeoXDecimalString(raw, 6)} GAS`;
    } catch (_error) {
      return value;
    }
  }

  private formatNeoXTokenSupply(value: string | null, decimals: number | null): string {
    if (!value) {
      return '-';
    }

    try {
      const raw = formatUnits(BigInt(value), decimals ?? 0);

      return this.formatNeoXDecimalString(raw, 4);
    } catch (_error) {
      return value;
    }
  }

  private formatNeoXDecimalString(value: string, maxFractionDigits: number): string {
    const [wholePart, fractionPart = ''] = value.split('.');
    const groupedWhole = wholePart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const trimmedFraction = fractionPart.slice(0, maxFractionDigits).replace(/0+$/, '');
    if (!trimmedFraction) {
      return groupedWhole;
    }

    return `${groupedWhole}.${trimmedFraction}`;
  }

  private formatNeoXCompactNumber(value: number): string {
    if (!Number.isFinite(value)) {
      return '-';
    }

    return new Intl.NumberFormat('en-US', {
      minimumFractionDigits: value % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(value);
  }

  private shiftIsoDate(value: string, days: number): string {
    const parsed = parseDate(value);
    const shifted = new Date(parsed.getTime() + days * this.millisecondsPerDay);

    return formatDate(shifted, 'UTC');
  }

  private emptyTotals(): StatTotals {
    return {
      totalTxCount: 0,
      oracleCount: 0,
      transfersCount: 0,
      gasClaimsCount: 0,
      othersCount: 0,
      realUsageTotal: 0,
      totalTransfers: 0,
      uniqueSenders: 0,
      uniqueReceivers: 0,
      uniqueAddresses: 0,
      neoVolumeRaw: 0n,
      gasVolumeRaw: 0n,
      blockCount: 0,
    };
  }

  private formatTotals(totals: StatTotals) {
    return {
      oracle: formatNumber(totals.oracleCount),
      transfers: formatNumber(totals.transfersCount),
      gasClaims: formatNumber(totals.gasClaimsCount),
      others: formatNumber(totals.othersCount),
      transactionsExcludingGasClaims: formatNumber(totals.realUsageTotal),
      totalTxs: formatNumber(totals.totalTxCount),
      totalTransfers: formatNumber(totals.totalTransfers),
      activeAddresses: formatNumber(totals.uniqueAddresses),
      neoVolume: this.formatAmount('NEO', totals.neoVolumeRaw),
      gasVolume: toNumber(totals.gasVolumeRaw, 8).toFixed(2),
      blocks: formatNumber(totals.blockCount),
    };
  }

  private formatStat(stat: StatTotals) {
    return {
      totalTxCount: stat.totalTxCount,
      transactionsExcludingGasClaims: stat.realUsageTotal,
      oracleCount: stat.oracleCount,
      uniqueAddresses: stat.uniqueAddresses,
      neoVolume: this.formatAmount('NEO', stat.neoVolumeRaw),
      gasVolume: this.formatAmount('GAS', stat.gasVolumeRaw),
      othersCount: stat.othersCount,
      blockCount: stat.blockCount,
    };
  }

  private buildChartData(
    stats: Array<
      Awaited<ReturnType<StatsService['getLatestStats']>>[number] & {
        dateLabel: string;
      }
    >,
    assetStats: Array<
      Awaited<ReturnType<StatsService['getAssetStatsRange']>>[number] & {
        assetLabel?: string;
      }
    >,
  ) {
    const labels = stats.map((stat) => stat.dateLabel);
    const assetsSorted = [...assetStats].sort((a, b) => b.transferCount - a.transferCount);
    const topAssets = assetsSorted.slice(0, 5);
    const remainingAssets = assetsSorted.slice(5);
    const otherTransfers = remainingAssets.reduce((total, asset) => total + asset.transferCount, 0);
    const assetLabels = topAssets.map((asset) =>
      this.normalizeAssetLabel(asset.assetLabel, asset.asset),
    );
    const assetValues = topAssets.map((asset) => asset.transferCount);
    if (otherTransfers > 0) {
      assetLabels.push('Other');
      assetValues.push(otherTransfers);
    }

    return {
      labels,
      series: {
        oracle: stats.map((stat) => stat.oracleCount),
        transfers: stats.map((stat) => stat.transfersCount),
        gasClaims: stats.map((stat) => stat.gasClaimsCount),
        others: stats.map((stat) => stat.othersCount),
        transactionsExcludingGasClaims: stats.map((stat) => stat.realUsageTotal),
        totalTxs: stats.map((stat) => stat.totalTxCount),
        activeAddresses: stats.map((stat) => stat.uniqueAddresses),
        neoVolume: stats.map((stat) => toNumber(stat.neoVolumeRaw, 0)),
        gasVolume: stats.map((stat) => toNumber(stat.gasVolumeRaw, 8)),
      },
      assets: {
        labels: assetLabels,
        values: assetValues,
      },
    };
  }

  private normalizeAssetLabel(label?: string | null, fallback?: string | null): string {
    const value = (label ?? fallback ?? '').trim();
    if (!value) {
      return 'Unknown';
    }

    return value;
  }

  private async buildAssetLabelMap(
    assets: Array<string | null | undefined>,
  ): Promise<Map<string, string>> {
    const labels = new Map<string, string>();
    const uniqueAssets = new Set<string>();
    for (const asset of assets) {
      if (!asset) {
        continue;
      }

      uniqueAssets.add(asset);
    }

    const resolutionPromises: Array<Promise<void>> = [];
    for (const asset of uniqueAssets) {
      resolutionPromises.push(
        (async () => {
          const metadata = await this.assetMetadataService.getAssetMetadata(asset);
          labels.set(asset, metadata.label);
        })(),
      );
    }

    await Promise.all(resolutionPromises);

    return labels;
  }

  private async buildAssetDecimalsMap(
    assets: Array<string | null | undefined>,
  ): Promise<Map<string, number>> {
    const decimals = new Map<string, number>();
    const uniqueAssets = new Set<string>();
    for (const asset of assets) {
      if (!asset) {
        continue;
      }

      uniqueAssets.add(asset);
    }

    const resolutionPromises: Array<Promise<void>> = [];
    for (const asset of uniqueAssets) {
      resolutionPromises.push(
        (async () => {
          const metadata = await this.assetMetadataService.getAssetMetadata(asset);
          if (metadata.decimals !== null) {
            decimals.set(asset, metadata.decimals);
          }
        })(),
      );
    }

    await Promise.all(resolutionPromises);

    return decimals;
  }

  private getAssetLabel(asset: string | null | undefined, labels: Map<string, string>): string {
    if (!asset) {
      return '';
    }

    return labels.get(asset) ?? asset;
  }

  private getAssetDecimals(
    asset: string | null | undefined,
    decimalsMap: Map<string, number>,
  ): number | null {
    if (!asset) {
      return null;
    }

    return decimalsMap.get(asset) ?? null;
  }

  private formatPercentValue(value: number, total: number): string {
    if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) {
      return '0.00%';
    }

    const percent = (value / total) * 100;

    return `${percent.toFixed(2)}%`;
  }

  private formatTimestampLabel(value: Date): string {
    return value.toISOString().replace('T', ' ').replace('.000Z', ' UTC');
  }

  private buildDayHref(date: string): string {
    if (!date) {
      return '/days';
    }

    return `/day/${encodeURIComponent(date)}`;
  }

  private buildAssetHref(asset: string | null | undefined, from?: string, to?: string): string {
    if (!asset) {
      return '/dashboard';
    }

    const searchParams = new URLSearchParams();
    if (from) {
      searchParams.set('from', from);
    }

    if (to) {
      searchParams.set('to', to);
    }

    const query = searchParams.toString();
    const path = `/asset/${encodeURIComponent(asset)}`;
    if (!query) {
      return path;
    }

    return `${path}?${query}`;
  }

  private resolveDayPageSize(value?: string): number {
    const requested = this.parsePositiveInt(value, this.defaultDayPageSize);
    const clamped = Math.min(Math.max(requested, 1), this.maxDayPageSize);
    if (this.dayPageSizeOptions.includes(clamped)) {
      return clamped;
    }

    return this.defaultDayPageSize;
  }

  private parsePositiveInt(value: string | undefined, fallback: number): number {
    const parsed = Number.parseInt(value ?? '', 10);
    if (Number.isNaN(parsed) || parsed < 1) {
      return fallback;
    }

    return parsed;
  }

  private shortenAddress(value?: string) {
    if (!value) {
      return '';
    }

    if (value.length <= 12) {
      return value;
    }

    return `${value.slice(0, 6)}...${value.slice(-4)}`;
  }

  private formatTransactionTypeLabel(value: string) {
    switch (value) {
      case 'ORACLE': {
        return 'Oracle';
      }
      case 'NORMAL_TRANSFER': {
        return 'Transfer';
      }
      case 'GAS_CLAIM': {
        return 'GAS claim';
      }
      case 'IGNORED': {
        return 'Other';
      }
      default: {
        return value;
      }
    }
  }

  private formatAmount(asset: string | null | undefined, value: bigint, decimals?: number | null) {
    if (typeof decimals === 'number') {
      return formatUnits(value, decimals);
    }

    if (!asset) {
      return formatUnits(value, 0);
    }

    if (asset.trim().toUpperCase() === 'GAS') {
      return formatUnits(value, 8);
    }

    return formatUnits(value, 0);
  }

  private async getMarketPrices() {
    return this.marketPricesService.getMarketPrices();
  }
}
