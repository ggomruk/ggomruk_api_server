import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { MarketDocument as IMarket } from 'src/domain/market/schemas/market.schema';
import { CandleInterval, IklineData } from './interface/Ikline';

@Injectable()
export class MarketDataRepository {
  private readonly logger = new Logger(MarketDataRepository.name);
  constructor(
    @InjectModel('Market') private readonly marketModel: Model<IMarket>,
    @InjectModel('Market15m') private readonly market15mModel: Model<IMarket>,
  ) {}

  private model(interval: CandleInterval): Model<IMarket> {
    return interval === '15m' ? this.market15mModel : this.marketModel;
  }

  async insertData(
    data: IklineData,
    interval: CandleInterval = '1m',
  ): Promise<IMarket> {
    const query = {
      symbol: data.symbol,
      openTime: new Date(data.openTime),
      closeTime: new Date(data.closeTime),
    };
    const update = {
      $set: {
        symbol: data.symbol,
        openTime: new Date(data.openTime),
        closeTime: new Date(data.closeTime),
        open: parseFloat(data.open),
        high: parseFloat(data.high),
        low: parseFloat(data.low),
        close: parseFloat(data.close),
        volume: parseFloat(data.volume),
      },
    };
    const options = { upsert: true, new: true };

    const result = await this.model(interval).findOneAndUpdate(
      query,
      update,
      options,
    );
    return result;
  }

  async insertBulkData(data: IklineData[], interval: CandleInterval = '1m') {
    const operations = data.map((item) => ({
      updateOne: {
        filter: {
          symbol: item.symbol,
          openTime: new Date(item.openTime),
          closeTime: new Date(item.closeTime),
        },
        update: {
          $set: {
            symbol: item.symbol,
            openTime: new Date(item.openTime),
            closeTime: new Date(item.closeTime),
            open: parseFloat(item.open),
            high: parseFloat(item.high),
            low: parseFloat(item.low),
            close: parseFloat(item.close),
            volume: parseFloat(item.volume),
          },
        },
        upsert: true,
      },
    }));

    if (operations.length === 0) return;
    try {
      await this.model(interval).bulkWrite(operations, { ordered: false });
      this.logger.debug(
        `Data inserted/updated successfully (${data[0].symbol})`,
      );
    } catch (error) {
      this.logger.error(
        `Error inserting/updating data (${data[0].symbol}) => `,
        error,
      );
      // Rethrow so a failed page aborts this symbol's backfill; the gap scan
      // on the next startup finds and refills the hole.
      throw error;
    }
  }

  async getKlineDataCount(
    symbol: string,
    startDate: number,
    endDate: number,
  ): Promise<number> {
    const start = new Date(startDate);
    const end = new Date(endDate);

    const dataCount = await this.marketModel.countDocuments({
      symbol: { $eq: symbol },
      openTime: { $gte: start },
      closeTime: { $lte: end },
    });

    return dataCount;
  }

  async getLastKline(symbol: string): Promise<IMarket | null> {
    return this.marketModel.findOne({ symbol }).sort({ openTime: -1 }).exec();
  }

  /** Newest candle that opened strictly before `before`, or null. */
  async getLastKlineBefore(
    symbol: string,
    before: Date,
    interval: CandleInterval = '1m',
  ): Promise<IMarket | null> {
    return this.model(interval)
      .findOne({ symbol, openTime: { $lt: before } })
      .sort({ openTime: -1 })
      .exec();
  }

  /**
   * Streams the open times (epoch ms, ascending) of every stored candle for
   * `symbol` from `from` onwards. Uses a cursor with a projection so memory
   * stays bounded however much history exists.
   */
  async *streamOpenTimes(
    symbol: string,
    from: Date,
    interval: CandleInterval = '1m',
  ): AsyncGenerator<number> {
    const cursor = this.model(interval)
      .find({ symbol, openTime: { $gte: from } }, { openTime: 1, _id: 0 })
      .sort({ openTime: 1 })
      .lean()
      .cursor({ batchSize: 1000 });
    for await (const doc of cursor) {
      yield new Date((doc as { openTime: Date }).openTime).getTime();
    }
  }
}
