export type ChangeTone = 'positive' | 'negative' | 'neutral';

export type NavState = {
  dashboard?: boolean;
  neoX?: boolean;
  neoFS?: boolean;
  faq?: boolean;
  specialThanks?: boolean;
};

export type MarketPriceEntry = {
  price: string | null;
  change24h: string | null;
  tone: ChangeTone;
};

export type MarketPrices = {
  neo: MarketPriceEntry;
  gas: MarketPriceEntry;
};

type SharedPageData = {
  marketPrices?: MarketPrices;
};

export type DashboardTotals = {
  totalTxs: string;
  transactionsExcludingGasClaims: string;
  oracle: string;
  others: string;
  activeAddresses: string;
  neoVolume: string;
  gasVolume: string;
  blocks: string;
};

export type DashboardAddress = {
  address: string;
  shortAddress: string;
  addressLabel?: string;
  transferCount: string;
};

export type DashboardAssetBreakdown = {
  assetLabel: string;
  assetHref?: string;
  transferCount: string;
  volumeLabel: string;
};

export type DashboardChartData = {
  labels: string[];
  series: {
    oracle: number[];
    transfers: number[];
    gasClaims: number[];
    others: number[];
    transactionsExcludingGasClaims: number[];
    totalTxs: number[];
    activeAddresses: number[];
    neoVolume: number[];
    gasVolume: number[];
  };
  assets: {
    labels: string[];
    values: number[];
  };
};

export type DashboardData = SharedPageData & {
  nav?: NavState;
  totals?: DashboardTotals;
  chartData?: DashboardChartData;
  rangeLabel?: string;
  rangeFrom?: string;
  rangeTo?: string;
  topSenders?: DashboardAddress[];
  topReceivers?: DashboardAddress[];
  assetBreakdown?: DashboardAssetBreakdown[];
};

export type MetricCard = {
  label: string;
  value: string;
  detail?: string;
  accent?: boolean;
};

export type NeoXChartData = {
  labels: string[];
  series: {
    transactions: number[];
    rollingAverage: number[];
    cumulativeTransactions: number[];
  };
};

export type NeoXRecentTransaction = {
  hash: string;
  shortHash: string;
  timestampLabel: string;
  methodLabel: string;
  statusLabel: string;
  fromLabel: string;
  fromMeta: string;
  fromHref?: string | null;
  toLabel: string;
  toMeta: string;
  toHref?: string | null;
  feeLabel: string;
  typeLabel: string;
};

export type NeoXToken = {
  address: string;
  shortAddress: string;
  symbol: string;
  name: string;
  holdersLabel: string;
  totalSupplyLabel: string;
  typeLabel: string;
};

export type NeoXData = SharedPageData & {
  nav?: NavState;
  status?: 'ready' | 'empty' | 'error';
  message?: string | null;
  rangeLabel?: string;
  rangeFrom?: string;
  rangeTo?: string;
  availableRangeLabel?: string | null;
  summaryCards?: MetricCard[];
  chartData?: NeoXChartData | null;
  recentTransactions?: NeoXRecentTransaction[];
  topTokens?: NeoXToken[];
};

export type NeoFSChartData = {
  labels: string[];
  series: {
    objectCount: number[];
    objectCountChange: Array<number | null>;
  };
};

export type NeoFSDailyHistoryRow = {
  dateLabel: string;
  objectCountLabel: string;
  changeLabel: string;
  changeTone: ChangeTone;
  observedAtLabel: string;
};

export type NeoFSNodeLocationItem = {
  location: string;
  nodeCountLabel: string;
};

export type NeoFSData = SharedPageData & {
  nav?: NavState;
  status?: 'ready' | 'empty' | 'error';
  message?: string | null;
  rangeLabel?: string;
  rangeFrom?: string;
  rangeTo?: string;
  availableRangeLabel?: string | null;
  summaryCards?: MetricCard[];
  chartData?: NeoFSChartData | null;
  dailyHistory?: NeoFSDailyHistoryRow[];
  nodeLocations?: NeoFSNodeLocationItem[];
};

export type DaysStat = {
  dateLabel: string;
  totalTxCountLabel: string;
  oracleCountLabel: string;
  transfersCountLabel: string;
  gasClaimsCountLabel: string;
  othersCountLabel: string;
  transactionsExcludingGasClaimsLabel: string;
};

export type DaysData = SharedPageData & {
  nav?: NavState;
  stats?: DaysStat[];
  rangeLabel?: string;
  rangeFrom?: string;
  rangeTo?: string;
};

export type DayStat = {
  totalTxCount: number;
  transactionsExcludingGasClaims: number;
  oracleCount: number;
  uniqueAddresses: number;
  neoVolume: string;
  gasVolume: string;
  othersCount: number;
  blockCount: number;
};

export type DayTransaction = {
  txid?: string;
  timestampLabel: string;
  shortTxid: string;
  type: string;
  assetLabel: string;
  amountLabel: string;
  from: string | null;
  to: string | null;
  method: string | null;
};

export type DayAssetStat = {
  assetLabel: string;
  assetHref?: string;
  transferCount: number;
  volumeLabel: string;
};

export type DayPagination = {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
  pageSizeOptions?: number[];
};

export type DayData = SharedPageData & {
  nav?: NavState;
  date?: string;
  stat?: DayStat | null;
  transactions?: DayTransaction[];
  pagination?: DayPagination;
  assetStats?: DayAssetStat[];
};

export type AssetSummary = {
  volumeLabel: string;
  transferCount: string;
  txCount: string;
  activeAddresses: string;
  uniqueSenders: string;
  uniqueReceivers: string;
  transfersCount: string;
  otherCount: string;
  transferShare: string;
  oracleCount: string;
  gasClaimsCount: string;
  ignoredCount: string;
};

export type AssetTypeBreakdown = {
  key: string;
  label: string;
  count: string;
  share: string;
};

export type AssetDailyActivity = {
  dateLabel: string;
  dayHref: string;
  transferCount: string;
  txCount: string;
  uniqueSenders: string;
  uniqueReceivers: string;
  volumeLabel: string;
};

export type AssetAddress = {
  address: string;
  shortAddress: string;
  addressLabel?: string;
  transferCount: string;
  volumeLabel: string;
};

export type AssetRecentTransaction = {
  txid: string;
  shortTxid: string;
  timestampLabel: string;
  dayLabel: string;
  dayHref: string;
  type: string;
  amountLabel: string;
  transferCount: string;
  method: string | null;
};

export type AssetData = SharedPageData & {
  nav?: NavState;
  assetLabel?: string;
  assetId?: string;
  rangeLabel?: string;
  rangeFrom?: string;
  rangeTo?: string;
  summary?: AssetSummary | null;
  typeBreakdown?: AssetTypeBreakdown[];
  dailyActivity?: AssetDailyActivity[];
  topSenders?: AssetAddress[];
  topReceivers?: AssetAddress[];
  recentTransactions?: AssetRecentTransaction[];
};

export type AdminData = SharedPageData & {
  email?: string;
  defaultDate?: string;
  message?: string;
  error?: string;
};

export type AdminLoginData = SharedPageData & {
  email?: string;
  error?: string;
};

export type PageData =
  | DashboardData
  | NeoXData
  | NeoFSData
  | DaysData
  | DayData
  | AssetData
  | AdminData
  | AdminLoginData;
