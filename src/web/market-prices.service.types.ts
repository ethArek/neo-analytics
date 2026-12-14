export type ChangeTone = 'positive' | 'negative' | 'neutral';

export type MarketPrices = {
  neo: MarketPriceEntry;
  gas: MarketPriceEntry;
};

export type MarketPriceEntry = {
  price: string | null;
  change24h: string | null;
  tone: ChangeTone;
};

export type CoinPaprikaTicker = {
  quotes?: {
    USD?: {
      price?: unknown;
      percent_change_24h?: unknown;
    };
  };
};
