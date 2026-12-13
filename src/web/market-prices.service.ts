import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TtlCache } from '../common/cache.utils';
import { getConfigUrl } from '../common/config.utils';
import { fetchJsonWithTimeout } from '../common/fetch.utils';
import type {
  ChangeTone,
  CoinPaprikaTicker,
  MarketPriceEntry,
  MarketPrices,
} from './market-prices.service.types';

const NEO_COIN_PAPRIKA_ID = 'neo-neo';
const GAS_COIN_PAPRIKA_ID = 'gas-gas';
const MARKET_PRICES_CACHE_TTL_MS = 60 * 1000;

@Injectable()
export class MarketPricesService {
  private readonly logger = new Logger(MarketPricesService.name);
  private readonly requestTimeoutMs = 8000;
  private readonly marketPricesCache = new TtlCache<MarketPrices>();

  constructor(@Inject(ConfigService) private readonly configService: ConfigService) {}

  async getMarketPrices(): Promise<MarketPrices> {
    const cached = this.marketPricesCache.getValue();
    if (cached !== null) {
      return cached;
    }

    const existingPromise = this.marketPricesCache.getPromise();
    if (existingPromise) {
      return existingPromise;
    }

    const loader = this.loadMarketPrices();
    this.marketPricesCache.setPromise(loader);

    try {
      const result = await loader;
      this.marketPricesCache.set(result, MARKET_PRICES_CACHE_TTL_MS);

      return result;
    } finally {
      this.marketPricesCache.setPromise(null);
    }
  }

  private async loadMarketPrices(): Promise<MarketPrices> {
    const apiUrl = getConfigUrl(this.configService, 'app.coinPaprikaApiUrl');
    if (!apiUrl) {
      return this.emptyMarketPrices();
    }

    const [neo, gas] = await Promise.all([
      this.loadMarketEntry(apiUrl, NEO_COIN_PAPRIKA_ID),
      this.loadMarketEntry(apiUrl, GAS_COIN_PAPRIKA_ID),
    ]);

    return { neo, gas };
  }

  private async loadMarketEntry(apiUrl: string, coinId: string): Promise<MarketPriceEntry> {
    try {
      return await this.fetchCoinPaprikaMarketEntry(apiUrl, coinId);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to load market price for ${coinId} (${reason}).`);

      return this.emptyMarketPriceEntry();
    }
  }

  private emptyMarketPrices(): MarketPrices {
    return {
      neo: this.emptyMarketPriceEntry(),
      gas: this.emptyMarketPriceEntry(),
    };
  }

  private emptyMarketPriceEntry(): MarketPriceEntry {
    return {
      price: null,
      change24h: null,
      tone: 'neutral',
    };
  }

  private async fetchCoinPaprikaMarketEntry(
    apiUrl: string,
    coinId: string,
  ): Promise<MarketPriceEntry> {
    const payload = await fetchJsonWithTimeout<CoinPaprikaTicker>(
      `${apiUrl}/tickers/${coinId}?quotes=USD`,
      this.requestTimeoutMs,
    );
    const { price, percentChange24h } = this.parseCoinPaprikaTicker(payload);
    if (price === null || price <= 0) {
      return this.emptyMarketPriceEntry();
    }

    return {
      price: this.formatUsd(price),
      change24h: percentChange24h === null ? null : this.formatPercent(percentChange24h),
      tone: this.resolveTone(percentChange24h),
    };
  }

  private parseCoinPaprikaTicker(payload: unknown): {
    price: number | null;
    percentChange24h: number | null;
  } {
    if (!payload || typeof payload !== 'object') {
      return {
        price: null,
        percentChange24h: null,
      };
    }

    const ticker = payload as CoinPaprikaTicker;

    return {
      price: this.parsePrice(ticker.quotes?.USD?.price),
      percentChange24h: this.parsePrice(ticker.quotes?.USD?.percent_change_24h),
    };
  }

  private parsePrice(value: unknown): number | null {
    if (typeof value === 'number') {
      if (Number.isFinite(value)) {
        return value;
      }

      return null;
    }

    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }

    return null;
  }

  private formatUsd(value: number): string {
    const fractionDigits = this.resolveUsdFractionDigits(value);

    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(value);
  }

  private formatPercent(value: number): string {
    const sign = value > 0 ? '+' : '';

    return `${sign}${value.toFixed(2)}%`;
  }

  private resolveTone(value: number | null): ChangeTone {
    if (value === null || !Number.isFinite(value)) {
      return 'neutral';
    }

    if (value > 0) {
      return 'positive';
    }

    if (value < 0) {
      return 'negative';
    }

    return 'neutral';
  }

  private resolveUsdFractionDigits(value: number): number {
    if (value >= 1) {
      return 2;
    }

    if (value >= 0.1) {
      return 4;
    }

    if (value >= 0.01) {
      return 5;
    }

    if (value >= 0.001) {
      return 6;
    }

    return 8;
  }
}
