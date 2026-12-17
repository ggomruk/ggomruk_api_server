import envValidation, {
  isIngestEnabled,
  marketRetentionDays,
} from './config.validation';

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
    expect(
      validate({ INTERNAL_API_SECRET: 'a'.repeat(64) }).error,
    ).toBeUndefined();
  });
  it('rejects a short INTERNAL_API_SECRET', () => {
    expect(validate({ INTERNAL_API_SECRET: 'short' }).error).toBeDefined();
  });
  it('rejects the placeholder INTERNAL_API_SECRET', () => {
    expect(
      validate({
        INTERNAL_API_SECRET: '<GENERATE_RANDOM_SECRET_PLACEHOLDER_VALUE>',
      }).error,
    ).toBeDefined();
  });
  it('defaults INGEST_BACKFILL_DAYS to 30', () => {
    expect(
      validate({ INTERNAL_API_SECRET: 'a'.repeat(40) }).value
        .INGEST_BACKFILL_DAYS,
    ).toBe(30);
  });
  it('isIngestEnabled uses Joi boolean semantics', () => {
    expect(isIngestEnabled(undefined)).toBe(true);
    expect(isIngestEnabled('true')).toBe(true);
    expect(isIngestEnabled('false')).toBe(false);
    expect(isIngestEnabled('False')).toBe(false);
  });
  it('defaults MARKET_1M_RETENTION_DAYS to 30', () => {
    expect(
      validate({ INTERNAL_API_SECRET: 'a'.repeat(40) }).value
        .MARKET_1M_RETENTION_DAYS,
    ).toBe(30);
  });
  it('rejects MARKET_1M_RETENTION_DAYS below INGEST_BACKFILL_DAYS', () => {
    const { error } = validate({
      INTERNAL_API_SECRET: 'a'.repeat(40),
      INGEST_BACKFILL_DAYS: 30,
      MARKET_1M_RETENTION_DAYS: 7,
    });
    expect(error).toBeDefined();
  });
  it('marketRetentionDays parses the env value with a default of 30', () => {
    expect(marketRetentionDays(undefined)).toBe(30);
    expect(marketRetentionDays('45')).toBe(45);
    expect(marketRetentionDays('junk')).toBe(30);
  });
});
