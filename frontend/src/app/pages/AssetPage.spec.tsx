import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '../theme';
import type { AssetData } from '../types';
import { AssetPage } from './AssetPage';

describe('AssetPage', () => {
  beforeEach(() => {
    delete window.__PAGE_DATA__;
  });

  it('renders asset summary and tables', () => {
    const data: AssetData = {
      marketPrices: {
        neo: {
          price: '$12.34',
          change24h: '+2.40%',
          tone: 'positive',
        },
        gas: {
          price: '$3.21',
          change24h: '-1.10%',
          tone: 'negative',
        },
      },
      nav: {
        dashboard: true,
      },
      assetLabel: 'GAS',
      assetId: 'GAS',
      rangeLabel: '2026-03-01 to 2026-03-07',
      rangeFrom: '2026-03-01',
      rangeTo: '2026-03-07',
      summary: {
        volumeLabel: '12,340.00',
        transferCount: '210',
        txCount: '140',
        activeAddresses: '98',
        uniqueSenders: '52',
        uniqueReceivers: '63',
        transfersCount: '48',
        otherCount: '92',
        transferShare: '34.29%',
        oracleCount: '4',
        gasClaimsCount: '1',
        ignoredCount: '87',
      },
      typeBreakdown: [
        {
          key: 'IGNORED',
          label: 'Other',
          count: '87',
          share: '62.14%',
        },
        {
          key: 'NORMAL_TRANSFER',
          label: 'Transfer',
          count: '48',
          share: '34.29%',
        },
      ],
      dailyActivity: [
        {
          dateLabel: '2026-03-07',
          dayHref: '/day/2026-03-07',
          transferCount: '32',
          txCount: '20',
          uniqueSenders: '12',
          uniqueReceivers: '14',
          volumeLabel: '1,240.00',
        },
      ],
      topSenders: [
        {
          address: 'Nsender',
          shortAddress: 'Nsend...nder',
          addressLabel: 'Binance',
          transferCount: '44',
          volumeLabel: '5,500.00',
        },
      ],
      topReceivers: [
        {
          address: 'Nreceiver',
          shortAddress: 'Nrece...iver',
          addressLabel: 'Vault',
          transferCount: '40',
          volumeLabel: '4,800.00',
        },
      ],
      recentTransactions: [
        {
          txid: '0xabc123',
          shortTxid: '0xabc1...c123',
          timestampLabel: '2026-03-07 12:30 UTC',
          dayLabel: '2026-03-07',
          dayHref: '/day/2026-03-07',
          type: 'Other',
          amountLabel: '1,000.00',
          transferCount: '2',
          method: 'transfer',
        },
      ],
    };

    window.__PAGE_DATA__ = data;

    render(
      <ThemeProvider>
        <AssetPage />
      </ThemeProvider>,
    );

    expect(screen.getByRole('heading', { name: 'GAS' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Transfer volume, active addresses, and transaction mix for the selected asset.',
      ),
    ).toBeInTheDocument();
    expect(document.body).toHaveTextContent('NEO $12.34 (+2.40%)');
    expect(document.body).toHaveTextContent('GAS $3.21 (-1.10%)');
    expect(screen.getByText('Active addresses')).toBeInTheDocument();
    expect(screen.getByText('Activity mix')).toBeInTheDocument();
    expect(screen.getByText('Top senders')).toBeInTheDocument();
    expect(screen.getByText('Nsend...nder (Binance)')).toBeInTheDocument();
    expect(screen.getByText('Top receivers')).toBeInTheDocument();
    expect(screen.getByText('Daily activity')).toBeInTheDocument();
    const dayLinks = screen.getAllByRole('link', { name: '2026-03-07' });

    expect(dayLinks).toHaveLength(2);
    expect(dayLinks[0]).toHaveAttribute('href', '/day/2026-03-07');
    expect(dayLinks[1]).toHaveAttribute('href', '/day/2026-03-07');
    expect(screen.getByText('Recent transactions')).toBeInTheDocument();
    expect(screen.getByText('0xabc1...c123')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to dashboard' })).toHaveAttribute(
      'href',
      '/dashboard?from=2026-03-01&to=2026-03-07',
    );
  });

  it('renders a single empty state when there is no indexed activity', () => {
    const data: AssetData = {
      marketPrices: {
        neo: {
          price: '$12.34',
          change24h: '+2.40%',
          tone: 'positive',
        },
        gas: {
          price: '$3.21',
          change24h: '-1.10%',
          tone: 'negative',
        },
      },
      nav: {
        dashboard: true,
      },
      assetLabel: 'Unknown asset',
      assetId: '0xunknown',
      rangeLabel: '2026-03-01 to 2026-03-07',
      rangeFrom: '2026-03-01',
      rangeTo: '2026-03-07',
      summary: null,
      typeBreakdown: [],
      dailyActivity: [],
      topSenders: [],
      topReceivers: [],
      recentTransactions: [],
    };

    window.__PAGE_DATA__ = data;

    render(
      <ThemeProvider>
        <AssetPage />
      </ThemeProvider>,
    );

    expect(screen.getByText('No indexed context for this asset yet')).toBeInTheDocument();
    expect(screen.queryByText('No activity in the selected range')).not.toBeInTheDocument();
    expect(screen.queryByText('Activity mix')).not.toBeInTheDocument();
    expect(screen.queryByText('Recent transactions')).not.toBeInTheDocument();
  });
});
