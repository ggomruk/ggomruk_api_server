import { WhaleTransactionSchema } from './whale-transaction.schema';
import { ExchangeFlowSchema } from './exchange-flow.schema';

const NINETY_DAYS = 90 * 24 * 60 * 60;

describe.each([
  ['WhaleTransaction', WhaleTransactionSchema],
  ['ExchangeFlow', ExchangeFlowSchema],
])('%s schema retention', (_name, schema) => {
  it('has a 90-day TTL index on createdAt', () => {
    const ttl = schema
      .indexes()
      .find(([fields]) => (fields as any).createdAt === 1);
    expect(ttl).toBeDefined();
    expect(ttl[1].expireAfterSeconds).toBe(NINETY_DAYS);
  });

  it('has a createdAt path', () => {
    expect((schema as any).path('createdAt')).toBeDefined();
  });
});
