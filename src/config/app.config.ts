import { registerAs } from '@nestjs/config';

export default registerAs('app', () => ({
  databaseUrl: process.env.NEO_DATABASE_URL,
  neoNetwork: process.env.NEO_NETWORK ?? 'MainNet',
  doraApiUrls: [process.env.DORA_API_URL].filter((endpoint): endpoint is string =>
    Boolean(endpoint),
  ),
  coinPaprikaApiUrl: process.env.COINPAPRIKA_API_URL ?? 'https://api.coinpaprika.com/v1',
  neoXExplorerApiUrl: process.env.NEOX_EXPLORER_API_URL ?? 'https://xexplorer.neo.org/api/v2',
  neoFSStatusApiUrl: process.env.NEOFS_STATUS_API_URL ?? 'https://status.fs.neo.org/output.json',
  adminToken: process.env.ADMIN_TOKEN ?? '',
}));
