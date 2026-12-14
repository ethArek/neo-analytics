import { render, screen, waitFor } from '@testing-library/react';
import { initNeoFSCharts } from '../../charts/neo-fs';
import { ThemeProvider } from '../theme';
import type { NeoFSChartData, NeoFSData } from '../types';
import { NeoFSPage } from './NeoFSPage';

jest.mock('../../charts/neo-fs', () => ({
  initNeoFSCharts: jest.fn(),
}));

describe('NeoFSPage', () => {
  const chartData: NeoFSChartData = {
    labels: ['2026-12-13', '2026-12-14'],
    series: {
      objectCount: [149000, 149294],
      objectCountChange: [null, 294],
    },
  };

  beforeEach(() => {
    delete window.__PAGE_DATA__;
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('initializes charts and renders NeoFS metrics, table, and node locations', async () => {
    const data: NeoFSData = {
      marketPrices: {
        neo: {
          price: '$1.31',
          change24h: '-3.26%',
          tone: 'negative',
        },
        gas: {
          price: '$0.8425',
          change24h: '-2.25%',
          tone: 'negative',
        },
      },
      nav: {
        neoFS: true,
      },
      status: 'ready',
      rangeLabel: '2026-12-13 to 2026-12-14',
      rangeFrom: '2026-12-13',
      rangeTo: '2026-12-14',
      availableRangeLabel: '2026-12-13 to 2026-12-14',
      summaryCards: [
        {
          label: 'MainNet objects',
          value: '149,294',
          detail: '2026-12-14 20:20:04 UTC',
          accent: true,
        },
        {
          label: 'Used capacity',
          value: '603.1 GiB',
          detail: '0.63% of 93.61 TiB total',
        },
      ],
      chartData,
      dailyHistory: [
        {
          dateLabel: '2026-12-14',
          objectCountLabel: '149,294',
          changeLabel: '+294',
          changeTone: 'positive',
          observedAtLabel: '2026-12-14 20:20:04 UTC',
        },
      ],
      nodeLocations: [
        {
          location: 'Falkenstein',
          nodeCountLabel: '1 node',
        },
      ],
    };

    window.__PAGE_DATA__ = data;

    render(
      <ThemeProvider>
        <NeoFSPage />
      </ThemeProvider>,
    );

    const mockedInit = jest.mocked(initNeoFSCharts);
    await waitFor(() => {
      expect(mockedInit).toHaveBeenCalledWith(chartData, 'dark');
    });

    expect(screen.getByRole('heading', { name: 'NeoFS overview' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'NeoFS new' })).toHaveClass('nav-link', 'is-active');
    expect(screen.getByText('Used capacity')).toBeInTheDocument();
    expect(screen.getByText('603.1 GiB')).toBeInTheDocument();
    expect(screen.getByText('+294')).toBeInTheDocument();
    expect(screen.getByText('Falkenstein')).toBeInTheDocument();
    expect(screen.getByText('1 node')).toBeInTheDocument();
  });
});
