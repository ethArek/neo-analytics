import type React from 'react';
import { useEffect } from 'react';
import { initNeoFSCharts } from '../../charts/neo-fs';
import { DateRangeForm } from '../components/DateRangeForm';
import { Navbar } from '../components/Navbar';
import { useTheme } from '../theme';
import type { MetricCard, NeoFSData, NeoFSDailyHistoryRow, NeoFSNodeLocationItem } from '../types';
import { delayStyle, ensureArray, getPageData } from '../utils';

const MetricGrid: React.FC<{
  cards: MetricCard[];
}> = ({ cards }) => {
  return (
    <section className="summary-grid">
      {cards.map((card, index) => (
        <div
          key={`${card.label}-${index}`}
          className={`card ${card.accent ? 'accent' : ''}`}
          data-animate
          style={delayStyle(`${0.04 + index * 0.04}s`)}
        >
          <span>{card.label}</span>
          <strong>{card.value}</strong>
          {card.detail ? <small>{card.detail}</small> : null}
        </div>
      ))}
    </section>
  );
};

const DailyHistoryTable: React.FC<{
  rows: NeoFSDailyHistoryRow[];
}> = ({ rows }) => {
  return (
    <section className="table" data-animate style={delayStyle('0.28s')}>
      <div className="table-toolbar">
        <div>
          <h3>Daily MainNet object snapshots</h3>
          <p className="summary-subtitle">
            Latest UTC daily observation recorded from the NeoFS status feed.
          </p>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>MainNet objects</th>
            <th>Daily change</th>
            <th>Observed (UTC)</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={4}>No NeoFS daily snapshots available for this range yet.</td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.dateLabel}>
                <td className="mono">{row.dateLabel}</td>
                <td>{row.objectCountLabel}</td>
                <td>
                  <span className={`market-ticker-change is-${row.changeTone}`}>
                    {row.changeLabel}
                  </span>
                </td>
                <td className="mono">{row.observedAtLabel}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </section>
  );
};

const NodeLocationsList: React.FC<{
  items: NeoFSNodeLocationItem[];
}> = ({ items }) => {
  return (
    <div className="list-card" data-animate style={delayStyle('0.34s')}>
      <h3>MainNet storage node locations</h3>
      <p className="summary-subtitle">Current geographic distribution from NeoFS Status.</p>
      {items.length === 0 ? (
        <p className="summary-subtitle">No MainNet node locations are available right now.</p>
      ) : (
        <ul>
          {items.map((item) => (
            <li key={item.location}>
              <div>
                <div>{item.location}</div>
              </div>
              <div className="asset-address-value">
                <strong>{item.nodeCountLabel}</strong>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const NeoFSPage: React.FC = () => {
  const { theme } = useTheme();
  const data = getPageData<NeoFSData>();
  const rangeFrom = data.rangeFrom ?? '';
  const rangeTo = data.rangeTo ?? '';
  const rangeLabel = data.rangeLabel ?? 'Live status snapshot';
  const availableRangeLabel = data.availableRangeLabel ?? null;
  const summaryCards = ensureArray(data.summaryCards);
  const dailyHistory = ensureArray(data.dailyHistory);
  const nodeLocations = ensureArray(data.nodeLocations);

  useEffect(() => {
    if (data.chartData) {
      initNeoFSCharts(data.chartData, theme);
    }
  }, [data.chartData, theme]);

  return (
    <main className="container">
      <Navbar nav={data.nav} marketPrices={data.marketPrices} brandMark="FS" brandHref="/neo-fs" />

      <section className="summary-section">
        <div className="summary-header" data-animate style={delayStyle('0.02s')}>
          <div>
            <h2>NeoFS overview</h2>
            <p className="summary-subtitle">
              MainNet object storage growth, container capacity, network health, and daily object
              snapshots.
            </p>
          </div>
          <div className="hero-links">
            <span className="pill">{rangeLabel}</span>
            {availableRangeLabel ? (
              <span className="pill">Available {availableRangeLabel}</span>
            ) : null}
          </div>
        </div>
      </section>

      <section className="range-analytics-section">
        <div className="range-analytics-header" data-animate style={delayStyle('0.06s')}>
          <div>
            <h2>Range analytics</h2>
            <p className="summary-subtitle">
              Filter stored NeoFS MainNet daily object history across the available date window.
            </p>
          </div>
          <span className="pill">NeoFS</span>
        </div>
        <DateRangeForm from={rangeFrom} to={rangeTo} animateDelay="0.08s" />
      </section>

      {data.message ? (
        <section className="empty-state" data-animate style={delayStyle('0.12s')}>
          <h2>
            {data.status === 'error'
              ? 'NeoFS data unavailable'
              : 'No NeoFS snapshots in this range'}
          </h2>
          <p>{data.message}</p>
        </section>
      ) : null}

      {summaryCards.length > 0 ? <MetricGrid cards={summaryCards} /> : null}

      {data.chartData ? (
        <section className="chart-grid">
          <div className="chart-card full" data-animate style={delayStyle('0.16s')}>
            <div className="chart-title">
              <h3>Daily MainNet objects</h3>
              <span>End-of-day reported object count</span>
            </div>
            <div className="chart-area">
              <canvas id="chart-neofs-objects" className="chart-canvas"></canvas>
            </div>
          </div>
          <div className="chart-card full" data-animate style={delayStyle('0.22s')}>
            <div className="chart-title">
              <h3>Daily net object change</h3>
              <span>Day-over-day change in reported MainNet objects</span>
            </div>
            <div className="chart-area">
              <canvas id="chart-neofs-change" className="chart-canvas"></canvas>
            </div>
          </div>
        </section>
      ) : null}

      <section className="list-grid">
        <NodeLocationsList items={nodeLocations} />
      </section>

      <DailyHistoryTable rows={dailyHistory} />
    </main>
  );
};
