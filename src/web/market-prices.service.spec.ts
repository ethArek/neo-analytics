import { ConfigService } from '@nestjs/config';
import { MarketPricesService } from './market-prices.service';

describe('MarketPricesService', () => {
  const coinPaprikaApiUrl = 'https://api.coinpaprika.com/v1';

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reuses cached CoinPaprika market prices across concurrent requests', async () => {
    const service = new MarketPricesService(
      new ConfigService({
        app: {
          coinPaprikaApiUrl,
        },
      }),
    );
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === `${coinPaprikaApiUrl}/tickers/neo-neo?quotes=USD`) {
        return new Response(
          JSON.stringify({
            quotes: { USD: { price: 12.34, percent_change_24h: 14.85 } },
          }),
          {
            status: 200,
          },
        );
      }

      if (url === `${coinPaprikaApiUrl}/tickers/gas-gas?quotes=USD`) {
        return new Response(
          JSON.stringify({
            quotes: { USD: { price: 3.21, percent_change_24h: -1.1 } },
          }),
          {
            status: 200,
          },
        );
      }

      return new Response('error', { status: 404 });
    });

    await Promise.all([service.getMarketPrices(), service.getMarketPrices()]);
    await service.getMarketPrices();

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('returns formatted NEO and GAS prices from the latest feed', async () => {
    const service = new MarketPricesService(
      new ConfigService({
        app: {
          coinPaprikaApiUrl,
        },
      }),
    );

    jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === `${coinPaprikaApiUrl}/tickers/neo-neo?quotes=USD`) {
        return new Response(
          JSON.stringify({
            quotes: { USD: { price: 12.34, percent_change_24h: 14.85 } },
          }),
          {
            status: 200,
          },
        );
      }

      if (url === `${coinPaprikaApiUrl}/tickers/gas-gas?quotes=USD`) {
        return new Response(
          JSON.stringify({
            quotes: { USD: { price: 3.21, percent_change_24h: -1.1 } },
          }),
          {
            status: 200,
          },
        );
      }

      return new Response('error', { status: 404 });
    });

    const result = await service.getMarketPrices();

    expect(result).toEqual({
      neo: {
        price: '$12.34',
        change24h: '+14.85%',
        tone: 'positive',
      },
      gas: {
        price: '$3.21',
        change24h: '-1.10%',
        tone: 'negative',
      },
    });
  });

  it('returns empty market prices when the latest feed fails', async () => {
    const service = new MarketPricesService(
      new ConfigService({
        app: {
          coinPaprikaApiUrl,
        },
      }),
    );

    jest.spyOn(global, 'fetch').mockResolvedValue(new Response('error', { status: 500 }));

    const result = await service.getMarketPrices();

    expect(result).toEqual({
      neo: {
        price: null,
        change24h: null,
        tone: 'neutral',
      },
      gas: {
        price: null,
        change24h: null,
        tone: 'neutral',
      },
    });
  });

  it('keeps the available price without inventing a change when one ticker fails', async () => {
    const service = new MarketPricesService(new ConfigService({ app: { coinPaprikaApiUrl } }));
    jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/neo-neo?')) {
        return new Response('unavailable', { status: 503 });
      }

      return Response.json({ quotes: { USD: { price: 3.21, percent_change_24h: ' ' } } });
    });

    expect(await service.getMarketPrices()).toEqual({
      neo: { price: null, change24h: null, tone: 'neutral' },
      gas: { price: '$3.21', change24h: null, tone: 'neutral' },
    });
  });

  it('calls Coinpaprika ticker endpoints for NEO and GAS latest prices', async () => {
    const service = new MarketPricesService(
      new ConfigService({
        app: {
          coinPaprikaApiUrl,
        },
      }),
    );

    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (
        url === `${coinPaprikaApiUrl}/tickers/neo-neo?quotes=USD` ||
        url === `${coinPaprikaApiUrl}/tickers/gas-gas?quotes=USD`
      ) {
        return new Response(JSON.stringify({ quotes: { USD: { price: 1 } } }), {
          status: 200,
        });
      }

      return new Response('error', { status: 404 });
    });

    await service.getMarketPrices();

    expect(fetchSpy).toHaveBeenCalledWith(`${coinPaprikaApiUrl}/tickers/neo-neo?quotes=USD`, {
      signal: expect.any(AbortSignal),
      headers: {
        Accept: 'application/json',
      },
    });
    expect(fetchSpy).toHaveBeenCalledWith(`${coinPaprikaApiUrl}/tickers/gas-gas?quotes=USD`, {
      signal: expect.any(AbortSignal),
      headers: {
        Accept: 'application/json',
      },
    });
  });
});
