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

  it('caches tokens independently with a short TTL for failed responses', async () => {
    const service = new MarketPricesService(new ConfigService({ app: { coinPaprikaApiUrl } }));
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    let gasAttempts = 0;
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === `${coinPaprikaApiUrl}/tickers/neo-neo?quotes=USD`) {
        return Response.json({ quotes: { USD: { price: 12.34, percent_change_24h: 1.25 } } });
      }

      gasAttempts += 1;
      if (gasAttempts === 1) {
        return new Response('unavailable', { status: 503 });
      }

      return Response.json({ quotes: { USD: { price: 3.21, percent_change_24h: -0.5 } } });
    });

    const first = await service.getMarketPrices();
    expect(first.neo.price).toBe('$12.34');
    expect(first.gas.price).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    now += 5_000;
    const withinErrorTtl = await service.getMarketPrices();
    expect(withinErrorTtl).toEqual(first);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    now += 5_000;
    const recovered = await service.getMarketPrices();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(recovered).toEqual({
      neo: {
        price: '$12.34',
        change24h: '+1.25%',
        tone: 'positive',
      },
      gas: {
        price: '$3.21',
        change24h: '-0.50%',
        tone: 'negative',
      },
    });
  });

  it.each([
    { percent: 0.004, expectedChange: '0.00%', expectedTone: 'neutral' },
    { percent: -0.004, expectedChange: '0.00%', expectedTone: 'neutral' },
    { percent: 0.005, expectedChange: '+0.01%', expectedTone: 'positive' },
    { percent: -0.005, expectedChange: '-0.01%', expectedTone: 'negative' },
    { percent: 1.005, expectedChange: '+1.01%', expectedTone: 'positive' },
    { percent: -1.005, expectedChange: '-1.01%', expectedTone: 'negative' },
    { percent: 1e-7, expectedChange: '0.00%', expectedTone: 'neutral' },
  ])('rounds $percent symmetrically to $expectedChange ($expectedTone)', async ({
    percent,
    expectedChange,
    expectedTone,
  }) => {
    const service = new MarketPricesService(new ConfigService({ app: { coinPaprikaApiUrl } }));
    jest.spyOn(global, 'fetch').mockImplementation(async () => {
      return Response.json({ quotes: { USD: { price: 10, percent_change_24h: percent } } });
    });

    const result = await service.getMarketPrices();
    expect(result.neo).toEqual({
      price: '$10.00',
      change24h: expectedChange,
      tone: expectedTone,
    });
  });
});
