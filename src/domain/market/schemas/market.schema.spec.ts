import { buildMarketSchema } from './market.schema';

describe('buildMarketSchema', () => {
  it('1m schema has a TTL index on openTime', () => {
    const s = buildMarketSchema('markets', 30);
    expect(s.indexes()).toContainEqual([
      { openTime: 1 },
      expect.objectContaining({ expireAfterSeconds: 30 * 86400 }),
    ]);
  });

  it('has exactly one {symbol, openTime...} index and it is unique', () => {
    const idx = buildMarketSchema('markets', 30)
      .indexes()
      .filter(([k]) => 'symbol' in k);
    expect(idx).toEqual([
      [
        { symbol: 1, openTime: 1, closeTime: 1 },
        expect.objectContaining({ unique: true }),
      ],
    ]);
  });

  it('has no TTL index when no retention is given', () => {
    const ttl = buildMarketSchema('markets_15m')
      .indexes()
      .filter(([, o]) => o && 'expireAfterSeconds' in o);
    expect(ttl).toEqual([]);
  });

  it('stores no timestamps or version key, in the named collection', () => {
    const s = buildMarketSchema('markets_15m');
    expect(s.get('timestamps')).toBeFalsy();
    expect(s.get('versionKey')).toBe(false);
    expect(s.get('collection')).toBe('markets_15m');
  });
});
