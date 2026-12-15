import { DynamicModule, Module } from '@nestjs/common';
import { MarketIngestModule } from './market/market-ingest.module';
import { OnchainIngestModule } from './onchain/onchain-ingest.module';

@Module({})
export class IngestModule {
  /**
   * Binance kline + on-chain ingestion. When disabled (INGEST_ENABLED=false)
   * nothing is imported, so no websocket/cron/HTTP clients are created.
   */
  static register(enabled: boolean): DynamicModule {
    return {
      module: IngestModule,
      imports: enabled ? [MarketIngestModule, OnchainIngestModule] : [],
    };
  }
}
