import { Prisma, TxType } from '@prisma/client';
import { StatsService } from './stats.service';

class PrismaServiceStub {
  $queryRaw = jest.fn();
}

describe('StatsService', () => {
  it('returns asset transaction type breakdown ordered by count', async () => {
    const prisma = new PrismaServiceStub();
    prisma.$queryRaw.mockResolvedValue([
      {
        type: TxType.NORMAL_TRANSFER,
        txCount: 4n,
      },
      {
        type: TxType.IGNORED,
        txCount: 7n,
      },
    ]);
    const service = Reflect.construct(StatsService, [prisma]);

    const result = await service.getAssetTransactionTypeBreakdownRange(
      '0xasset',
      '2026-03-01',
      '2026-03-07',
    );

    expect(result).toEqual([
      {
        type: TxType.IGNORED,
        txCount: 7,
      },
      {
        type: TxType.NORMAL_TRANSFER,
        txCount: 4,
      },
    ]);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('maps recent asset transactions with bigint amounts', async () => {
    const prisma = new PrismaServiceStub();
    prisma.$queryRaw.mockResolvedValue([
      {
        date: new Date('2026-03-07T00:00:00.000Z'),
        txid: '0xassettx',
        type: TxType.IGNORED,
        timestamp: new Date('2026-03-07T12:30:00.000Z'),
        amountRaw: new Prisma.Decimal('123450000'),
        transferCount: 2n,
        method: 'transfer',
      },
    ]);
    const service = Reflect.construct(StatsService, [prisma]);

    const result = await service.getRecentAssetTransactionsRange(
      '0xasset',
      '2026-03-01',
      '2026-03-07',
      5,
    );

    expect(result).toEqual([
      {
        date: new Date('2026-03-07T00:00:00.000Z'),
        txid: '0xassettx',
        type: TxType.IGNORED,
        timestamp: new Date('2026-03-07T12:30:00.000Z'),
        amountRaw: 123450000n,
        transferCount: 2,
        method: 'transfer',
      },
    ]);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
