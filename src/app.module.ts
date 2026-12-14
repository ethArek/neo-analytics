import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import appConfig from './config/app.config';
import { PrismaService } from './common/prisma.service';
import { RpcNeoClient } from './neo-client/neo-client.service';
import { NEO_CLIENT } from './neo-client/neo-client.provider';
import { IngestionService } from './ingestion/ingestion.service';
import { IngestionJob } from './ingestion/ingestion.job';
import { NeoFSObjectStatsJob } from './ingestion/neo-fs-object-stats.job';
import { StatsService } from './stats/stats.service';
import { WebController } from './web/web.controller';
import { ApiController } from './web/api.controller';
import { AdminController } from './admin/admin.controller';
import { AdminService } from './admin/admin.service';
import { AssetMetadataService } from './web/asset-metadata.service';
import { NeoXHistoryJob } from './web/neo-x-history.job';
import { NeoXHistoryService } from './web/neo-x-history.service';
import { NeoXService } from './web/neo-x.service';
import { MarketPricesService } from './web/market-prices.service';
import { NeoFSService } from './web/neo-fs.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig],
    }),
    ScheduleModule.forRoot(),
  ],
  controllers: [WebController, ApiController, AdminController],
  providers: [
    PrismaService,
    IngestionService,
    IngestionJob,
    NeoFSObjectStatsJob,
    StatsService,
    AdminService,
    AssetMetadataService,
    MarketPricesService,
    NeoFSService,
    NeoXService,
    NeoXHistoryService,
    NeoXHistoryJob,
    {
      provide: NEO_CLIENT,
      useClass: RpcNeoClient,
    },
  ],
})
export class AppModule {}
