import { IngestModule } from './ingest.module';
import { MarketIngestModule } from './market/market-ingest.module';
import { OnchainIngestModule } from './onchain/onchain-ingest.module';

describe('IngestModule', () => {
  it('imports nothing when disabled', () => {
    expect(IngestModule.register(false).imports).toEqual([]);
  });

  it('imports market and onchain ingest modules when enabled', () => {
    const imports = IngestModule.register(true).imports;
    expect(imports).toContain(MarketIngestModule);
    expect(imports).toContain(OnchainIngestModule);
  });
});
