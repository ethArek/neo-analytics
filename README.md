# Neo Analytics

Neo Analytics is a NestJS + React (Vite) dashboard that tracks Neo N3 daily activity and classifies transactions into oracle transactions, gas claims, transfers, and other transactions. It provides a public-facing dashboard, a JSON API for analytics, and admin endpoints for running ingestion jobs.

## Project overview

- **Data ingestion**: Pulls Neo N3 block data via Dora REST API, extracts NEP-17 transfer activity, and stores per-transaction/per-transfer records plus daily aggregates in PostgreSQL (via Prisma).
- **Scheduling**: A daily cron runs at `01:10 Europe/Warsaw` to ingest the previous UTC day, and an hourly retry checks whether the latest day is still missing.
- **Classification** uses known oracle contracts and notifications, GAS claim patterns, and transfer data to categorize transactions.
- **Presentation**: NestJS renders the HTML shell + page data, React (Vite) hydrates the UI, and a JSON API exposes analytics for external consumers.

## Metric definitions

- **Transactions excluding GAS claims**: `total transactions - GAS claims`
- **Oracle transactions**: Detected oracle/data-feed traffic, included in total transactions and transactions excluding GAS claims, and tracked separately from transfers and ignored transactions
- **Others**: Transactions left outside the oracle, GAS claim, and transfer categories, including self-transfers and zero-amount transfers

## Architecture

```mermaid
flowchart LR
  subgraph "External Services"
    Dora["Dora REST API"]
    CoinPaprika["Coinpaprika API"]
  end

  subgraph "NestJS Application"
    Cron["Cron schedules"]
    NeoClient["RpcNeoClient"]
    Ingest["IngestionService"]
    Classifier["Transaction classifier"]
    Stats["StatsService"]
    MarketPrices["MarketPricesService"]
    Web["WebController"]
    Admin["AdminController"]
    API["ApiController"]
    Common["Shared utils + types"]
  end

  DB[("PostgreSQL via Prisma")]
  UI["React (Vite) pages"]
  Consumers["External consumers"]

  Dora -->|REST| NeoClient
  Cron --> Ingest
  NeoClient --> Ingest
  Ingest --> Classifier
  Classifier --> Ingest
  Ingest -->|transactions + aggregates| DB
  DB --> Stats
  Stats --> Web
  Stats --> API
  Admin -->|manual ingest/backfill| Ingest
  Common --> NeoClient
  Common --> Ingest
  Common --> Stats
  Common --> MarketPrices
  CoinPaprika -->|latest NEO/GAS navbar prices| MarketPrices
  MarketPrices --> Web
  MarketPrices --> Admin
  Web -->|HTML shell + window.__PAGE_DATA__| UI
  Admin -->|HTML shell + window.__PAGE_DATA__| UI
  API -->|JSON| Consumers
```

Public and admin pages are server-rendered by NestJS and hydrated from `window.__PAGE_DATA__`. The
latest NEO/GAS navbar ticker comes from CoinPaprika.

## Requirements

- Node.js 18+
- PostgreSQL database

## Environment variables

```bash
NEO_DATABASE_URL="postgresql://user:password@localhost:5432/neo_usage"
NEO_NETWORK=MainNet
DORA_API_URL="https://api.coz.io"
COINPAPRIKA_API_URL="https://api.coinpaprika.com/v1"
ADMIN_TOKEN="change-me"
```

`COINPAPRIKA_API_URL` is used for the latest NEO/GAS prices shown at the top of pages.

## Setup

1. Clone the repo and install dependencies:

   ```bash
   npm install
   ```

2. Configure environment variables (copy the block above into your shell or a local `.env` file, or start from `.env.example`).
3. Generate Prisma client and run migrations:

   ```bash
   npm run prisma:generate
   npm run prisma:migrate
   ```

4. Start the development server:

   ```bash
   npm run start:dev
   ```

5. If you want to use the admin UI, provision at least one admin user:

   ```bash
   npm run admin:create -- --email admin@example.com --password "replace-with-a-strong-password"
   ```

## Running

```bash
npm run start:dev
```

For React development with hot reload, run the Vite dev server in another terminal and set `VITE_DEV_SERVER_URL`
(for example `http://localhost:5173`) so the server renders the Vite scripts.

```bash
npm run dev:client
```

Visit http://localhost:3000/dashboard to see the dashboard.
The FAQ is available at http://localhost:3000/faq.
Swagger docs are available at http://localhost:3000/api/docs (stats endpoints only).

The dashboard supports date range filters via `?from=YYYY-MM-DD&to=YYYY-MM-DD`.

## CSV export

Export the same Dora-fetched transactions used by the transaction classifier for a UTC day:

```bash
npm run export:dora-csv -- 2026-02-18
```

This command runs `scripts/export-dora-transactions-csv.js`.

The exporter:

- fetches transactions directly from Dora
- classifies them with the same rules as ingestion
- writes a CSV to `exports/dora-transactions-YYYY-MM-DD.csv` by default
- prints progress while scanning blocks so long full-day runs are visible in the terminal
- prints a final type summary for `ORACLE`, `TRANSFER`, `GAS_CLAIM`, and `IGNORED`

You can override the output path with `--out path/to/file.csv`.

For shorter verification runs, you can also export a UTC time window:

```bash
npm run export:dora-csv -- --from 2026-03-13T00:00:00Z --to 2026-03-13T00:10:00Z
```

Example with a custom output file:

```bash
npm run export:dora-csv -- --from 2026-03-13T00:00:00Z --to 2026-03-13T00:10:00Z --out exports/oracle-sample.csv
```

The CSV is intended for auditing classification decisions and includes fields such as:

- transaction type
- classification reason
- transfer count
- invocation method and contract
- notification names and notification contracts
- serialized transfer list

Full UTC day exports can take a while because the script scans the relevant Dora block range and fetches
application logs for classification.

## Build + deployment

```bash
npm install
npm run prisma:generate
npm run prisma:migrate
npm run build
npm run start
```

The build outputs the React client bundle to `public/app` and the NestJS server serves it using the Vite
manifest. Ensure the `public/app` directory is deployed alongside the server bundle.

If you want to serve a prebuilt client bundle from a different host or CDN (or run the Vite dev server),
set `VITE_DEV_SERVER_URL` to point at the host URL so the server renders the correct script tags.

## Classification rules

Classification is handled in `src/classifier/classifier.ts` and is deterministic.

- **Gas claim**
  - Gas claims are detected based on transaction data: GAS transfers with no `from` address (or an empty `from` field).
  - This pattern indicates GAS being distributed from the system to a user, which is characteristic of gas claim operations in Neo N3.
  - GAS transfers with a valid `from` address are classified as transfers.
- **Oracle**
  - Oracle transactions are detected from known oracle/data-feed contracts and oracle-style notifications (for example `FeedUpdated`, `OracleRequested`, and `OracleFulfilled`).
  - These transactions are tracked separately from transfers so contract maintenance traffic does not look like user transfer activity.
- **Transfer**
  - The first transfer determines this classification after the oracle, GAS claim, and ignored checks.
- **Ignored**
  - Self-transfers (`from == to`) count toward Others and total transactions.
  - Zero-amount transfers are ignored if an amount is provided.

Precedence order: **oracle > gas claim > ignored > transfer**.

Transaction summaries and CSV rows use the addresses, asset and amount of the same transfer.
GAS claims use the matching GAS distribution. Other transactions use the first transfer, if any.
The swap removal migration moves historical swaps into Others and drops their USD values.
Rebuild affected days from Dora to apply the current classification rules to historical data.

If you want previously ingested days to show oracle counts separately, rebuild those days after deploying the
oracle classification changes.

## Neo data provider

The provider is abstracted behind the `NeoClient` interface (`src/neo-client/neo-client.interface.ts`).
The implementation uses Dora REST endpoints to scan blocks by date and extract NEP-17 `Transfer`
notifications for transactions (`src/neo-client/neo-client.service.ts`).

Day imports stage full batches in the system temporary directory. The process needs write access
and enough free space for one day's records per concurrent import. After all pages arrive, a single
database transaction replaces the records, aggregates and cursor with a two-minute timeout.
If fetching or saving fails, the previously committed day remains available.

It relies on:

- `height`
- `block`
- `log`
- `asset`
- `contract`

## Analytics API

- `GET /api/stats` (latest 30 days) or `?from=YYYY-MM-DD&to=YYYY-MM-DD`
- `GET /api/stats/summary` (totals for range)
- `GET /api/stats/assets` (asset transfer breakdown)
- `GET /api/stats/methods` (top invocation methods)
- `GET /api/stats/contracts` (top contracts)
- `GET /api/stats/top` with `type=senders|receivers`

Stats responses include daily counters such as `oracleCount`, `transfersCount`,
`gasClaimsCount`, `othersCount`, and `transactionsExcludingGasClaims`.

## Admin job endpoints

- `POST /api/jobs/run` with optional `{ "date": "YYYY-MM-DD" }` and `x-admin-token` header.
- `POST /api/jobs/rebuild` with `{ "date": "YYYY-MM-DD" }` and `x-admin-token` header.
- `POST /api/jobs/backfill` with `{ "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }` and `x-admin-token` header.
- `POST /api/jobs/backfill-last-30` with `x-admin-token` header (ingests yesterday + previous 29 days).
- `POST /api/jobs/backfill-10-minutes` with optional `{ "from": "YYYY-MM-DDTHH:mm:ssZ" }` and `x-admin-token` header (defaults to the last 10 minutes, but safely rebuilds every touched UTC day instead of replacing one day with a partial slice).

## Admin UI

- `GET /admin/login` shows the login form.
- `GET /admin` shows the ingestion console for triggering manual ingestion runs.
- `POST /admin/login` submits credentials and creates a session.
- `POST /admin/ingest` triggers ingestion for a given date (requires a valid session).
- `POST /admin/logout` clears the session cookie.

Admin UI notes:

- Admin accounts are stored in the `AdminUser` table and are not created automatically from environment variables.
- Use `npm run admin:create -- --email admin@example.com --password "..."` to create or rotate an admin account password.
- Admin sessions now expire server-side after 7 days.
- Failed login attempts are rate-limited per client to reduce brute-force exposure.

## Tests

```bash
npm run lint
npm run format
npm test
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development workflow, testing guidance, and code style expectations.

## Security

Please review [SECURITY.md](SECURITY.md) for vulnerability reporting and disclosure guidance.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE).
