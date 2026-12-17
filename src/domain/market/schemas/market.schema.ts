import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document, Schema as MongooseSchema } from 'mongoose';
import { marketRetentionDays } from 'src/config/config.validation';

interface IMarket {
  openTime: Date;
  closeTime: Date;
  symbol: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

@Schema({ timestamps: false, versionKey: false })
export class MarketDocument extends Document implements IMarket {
  @Prop({ required: true, type: Date })
  openTime: Date;

  @Prop({ required: true, type: Date })
  closeTime: Date;

  @Prop({ required: true, type: String })
  symbol: string;

  @Prop({ type: Number, required: true })
  open: number;

  @Prop({ type: Number, required: true })
  high: number;

  @Prop({ type: Number, required: true })
  low: number;

  @Prop({ type: Number, required: true })
  close: number;

  @Prop({ type: Number, required: true })
  volume: number;
}

const SECONDS_PER_DAY = 86400;

/**
 * Candle schema bound to one collection. `ttlDays` adds a TTL index on
 * openTime so Atlas deletes candles older than that many days.
 */
export function buildMarketSchema(
  collection: string,
  ttlDays?: number,
): MongooseSchema<MarketDocument> {
  const schema = SchemaFactory.createForClass(MarketDocument);
  schema.set('collection', collection);
  schema.index({ symbol: 1, openTime: 1, closeTime: 1 }, { unique: true });
  if (ttlDays !== undefined) {
    schema.index(
      { openTime: 1 },
      { expireAfterSeconds: ttlDays * SECONDS_PER_DAY },
    );
  }
  return schema;
}

export const MarketSchema = buildMarketSchema('markets', marketRetentionDays());

/** 15m candles, kept indefinitely; backtests at 15m and above read these. */
export const Market15mSchema = buildMarketSchema('markets_15m');
