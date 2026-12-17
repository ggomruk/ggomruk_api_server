import * as Joi from 'joi';

/** INGEST_ENABLED parsed with the same Joi boolean rules as the env schema. */
export function isIngestEnabled(
  raw: string | undefined = process.env.INGEST_ENABLED,
): boolean {
  const { value, error } = Joi.boolean().default(true).validate(raw);
  return error ? true : (value as boolean);
}

/** MARKET_1M_RETENTION_DAYS parsed for the schema's TTL index (default 30). */
export function marketRetentionDays(
  raw: string | undefined = process.env.MARKET_1M_RETENTION_DAYS,
): number {
  const { value, error } = Joi.number()
    .integer()
    .min(1)
    .default(30)
    .validate(raw);
  return error ? 30 : (value as number);
}

export default () =>
  Joi.object({
    APP_NAME: Joi.string().default('stratyix API Server'),
    NODE_ENV: Joi.string().valid('dev', 'prod').default('dev'),
    PORT: Joi.number().default(4000),
    API_PREFIX: Joi.string().default('/api'),
    API_VERSION: Joi.string(),
    CLIENT_URL: Joi.string().default('http://localhost:3000'),
    CORS_ORIGIN: Joi.string().default('http://localhost:3000'),
    RESEND_API_KEY: Joi.string().allow('').optional(),
    MAIL_FROM: Joi.string().default('Stratyix <no-reply@stratyix.com>'),
    DB_HOST: Joi.string().required(),
    DB_PORT: Joi.number().default(27017),
    DB_USERNAME: Joi.string().optional(),
    DB_PASSWORD: Joi.string().optional(),
    DB_NAME: Joi.string().required(),
    REDIS_HOST: Joi.string().default('localhost'),
    REDIS_USERNAME: Joi.string().allow('').optional(),
    REDIS_PASSWORD: Joi.string().allow('').optional(),
    REDIS_PORT: Joi.number().default(6379),
    REDIS_RETRY: Joi.number().default(5),
    REDIS_DELAY: Joi.number().default(3000),
    WS_URL: Joi.string().default('ws://localhost'),
    WS_PORT: Joi.number().default(5678),
    JWT_SECRET: Joi.string().required(),
    JWT_EXPIRES_IN: Joi.string().required(),
    JWT_REFRESH_SECRET: Joi.string().required(),
    JWT_REFRESH_EXPIRES_IN: Joi.string().required(),
    INGEST_ENABLED: Joi.boolean().default(true),
    // Days of 1m history to backfill when a symbol has no stored candle
    INGEST_BACKFILL_DAYS: Joi.number().integer().min(1).max(365).default(30),
    // Days of 15m history to backfill and keep filled
    INGEST_15M_BACKFILL_DAYS: Joi.number()
      .integer()
      .min(1)
      .max(1095)
      .default(365),
    // Days 1m candles are kept (TTL). Must cover the backfill window, or the
    // TTL would delete what the backfill just wrote.
    MARKET_1M_RETENTION_DAYS: Joi.number()
      .integer()
      .min(Joi.ref('INGEST_BACKFILL_DAYS'))
      .default(30),
    BINANCE_API_KEY: Joi.string().allow('').optional(),
    BINANCE_SECRET_KEY: Joi.string().allow('').optional(),
    WHALE_ALERT_API_KEY: Joi.string().allow('').optional(),
    ETHERSCAN_API_KEY: Joi.string().allow('').optional(),
    BLOCKCHAIR_API_KEY: Joi.string().allow('').optional(),
    MIN_TRANSACTION_USD: Joi.number().default(500000),
    FREE_RETENTION_DAYS: Joi.number().default(7),
    PREMIUM_RETENTION_DAYS: Joi.number().default(90),
    STOCK_API_URL: Joi.string().default('http://stock:8000'),
    // Shared with the stock service: reject short or placeholder values
    INTERNAL_API_SECRET: Joi.string()
      .min(32)
      .pattern(/^[^<>]*$/, 'no placeholder')
      .required()
      .messages({
        'string.pattern.name':
          'INTERNAL_API_SECRET looks like a placeholder (contains < or >)',
      }),
  });
