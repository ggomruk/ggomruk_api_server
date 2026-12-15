import { OnchainIngestService } from './onchain-ingest.service';
import {
  BlockchainType,
  TransactionDirection,
  WalletType,
} from 'src/domain/onchain/schemas';

describe('OnchainIngestService schema mapping', () => {
  const makeService = () => {
    const txModel = { updateOne: jest.fn().mockResolvedValue({}) };
    const walletModel = {
      updateOne: jest.fn().mockResolvedValue({}),
      bulkWrite: jest.fn().mockResolvedValue({ upsertedCount: 1 }),
    };
    const whaleAlert = {
      parseDirection: jest.fn().mockReturnValue({
        direction: 'to_exchange',
        exchangeName: 'Binance',
      }),
    };
    const service = new OnchainIngestService(
      txModel as any,
      walletModel as any,
      {} as any,
      whaleAlert as any,
      {} as any,
      {} as any,
    );
    return { service, txModel, walletModel };
  };

  it('stores whale transactions using the API server schema fields', async () => {
    const { service, txModel } = makeService();
    await (service as any).processWhaleTransaction({
      hash: '0xabc',
      blockchain: 'bitcoin',
      symbol: 'btc',
      amount: 10,
      amount_usd: 1_000_000,
      timestamp: 1_700_000_000,
      from: { address: 'A', owner: 'x', owner_type: 'unknown' },
      to: { address: 'B', owner: 'Binance', owner_type: 'exchange' },
    });

    const doc = txModel.updateOne.mock.calls[0][1].$setOnInsert;
    expect(doc.blockchain).toBe(BlockchainType.BITCOIN);
    expect(doc.direction).toBe(TransactionDirection.TO_EXCHANGE);
    expect(doc.rawData.exchangeName).toBe('Binance');
    expect(doc).not.toHaveProperty('exchangeName');
  });

  it('seeds wallets using the API server schema fields', async () => {
    const { service, walletModel } = makeService();
    await (service as any).seedExchangeWallets();

    const wallet = walletModel.bulkWrite.mock.calls[0][0][0].updateOne.update
      .$setOnInsert;
    expect(wallet.blockchain).toBe(BlockchainType.BITCOIN);
    expect(wallet.walletType).toBe(WalletType.EXCHANGE);
    expect(wallet.exchange).toBe('Binance');
    expect(wallet.isKnownAddress).toBe(true);
    expect(wallet).not.toHaveProperty('exchangeName');
  });
});
