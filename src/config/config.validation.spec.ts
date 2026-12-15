import envValidation, { isIngestEnabled } from './config.validation';

const base = {
  DB_HOST: 'h',
  DB_NAME: 'n',
  JWT_SECRET: 'a',
  JWT_EXPIRES_IN: '15m',
  JWT_REFRESH_SECRET: 'b',
  JWT_REFRESH_EXPIRES_IN: '7d',
};
const validate = (extra: Record<string, unknown>) =>
  envValidation().validate({ ...base, ...extra });

describe('config validation', () => {
  it('accepts a 64-char hex INTERNAL_API_SECRET', () => {
    expect(validate({ INTERNAL_API_SECRET: 'a'.repeat(64) }).error).toBeUndefined();
  });
  it('rejects a short INTERNAL_API_SECRET', () => {
    expect(validate({ INTERNAL_API_SECRET: 'short' }).error).toBeDefined();
  });
  it('rejects the placeholder INTERNAL_API_SECRET', () => {
    expect(
      validate({ INTERNAL_API_SECRET: '<GENERATE_RANDOM_SECRET_PLACEHOLDER_VALUE>' }).error,
    ).toBeDefined();
  });
  it('defaults INGEST_BACKFILL_DAYS to 30', () => {
    expect(validate({ INTERNAL_API_SECRET: 'a'.repeat(40) }).value.INGEST_BACKFILL_DAYS).toBe(30);
  });
  it('isIngestEnabled uses Joi boolean semantics', () => {
    expect(isIngestEnabled(undefined)).toBe(true);
    expect(isIngestEnabled('true')).toBe(true);
    expect(isIngestEnabled('false')).toBe(false);
    expect(isIngestEnabled('False')).toBe(false);
  });
});
