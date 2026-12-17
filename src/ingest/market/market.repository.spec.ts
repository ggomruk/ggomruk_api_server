import { MarketDataRepository } from './market.repository';

const k = {
  symbol: 'BTCUSDT',
  openTime: 1,
  closeTime: 2,
  open: '1',
  high: '1',
  low: '1',
  close: '1',
  volume: '1',
};

describe('MarketDataRepository', () => {
  function build() {
    const m1: any = {
      findOneAndUpdate: jest.fn().mockResolvedValue(null),
      bulkWrite: jest.fn().mockResolvedValue(null),
    };
    const m15: any = {
      findOneAndUpdate: jest.fn().mockResolvedValue(null),
      bulkWrite: jest.fn().mockResolvedValue(null),
    };
    return { repo: new MarketDataRepository(m1, m15), m1, m15 };
  }
  it('writes 15m candles to the 15m model only', async () => {
    const { repo, m1, m15 } = build();
    await repo.insertData(k, '15m');
    await repo.insertBulkData([k], '15m');
    expect(m15.findOneAndUpdate).toHaveBeenCalled();
    expect(m15.bulkWrite).toHaveBeenCalled();
    expect(m1.findOneAndUpdate).not.toHaveBeenCalled();
    expect(m1.bulkWrite).not.toHaveBeenCalled();
  });
  it('defaults to the 1m model', async () => {
    const { repo, m1, m15 } = build();
    await repo.insertData(k);
    expect(m1.findOneAndUpdate).toHaveBeenCalled();
    expect(m15.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
