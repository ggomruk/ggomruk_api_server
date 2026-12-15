import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MarketDataRepository } from '../market.repository';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { IklineData } from '../interface/Ikline';
import { SYMBOL_LIST } from '../constants';
import { sleep } from 'src/utils/sleep';

const DAY_MS = 24 * 60 * 60 * 1000;
export const KLINE_PAGE_LIMIT = 1000;
const DEFAULT_BACKFILL_DAYS = 30;
const MAX_RATE_LIMIT_RETRIES = 5;

@Injectable()
export class ApiService implements OnModuleInit {
  private readonly logger = new Logger(ApiService.name);
  constructor(
    private marketDataService: MarketDataRepository,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  onModuleInit() {
    // Fire and forget: do not block application startup on the backfill.
    void this.initializeData();
  }

  /** Days of history to fetch when a symbol has no stored candle yet. */
  get backfillDays(): number {
    const raw = Number(this.configService.get('INGEST_BACKFILL_DAYS'));
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_BACKFILL_DAYS;
  }

  async initializeData() {
    const interval = '1m';
    const now = Date.now();
    const defaultStart = now - this.backfillDays * DAY_MS;

    // Snapshot every symbol's last stored candle BEFORE fetching anything: the
    // live websocket starts saving candles immediately, and on an empty
    // database that would otherwise make later symbols look "up to date".
    const lastCloseTimes = new Map<string, number | null>();
    for (const symbol of SYMBOL_LIST) {
      try {
        const last = await this.marketDataService.getLastKline(symbol);
        lastCloseTimes.set(
          symbol,
          last ? new Date(last.closeTime).getTime() : null,
        );
      } catch (error) {
        this.logger.error(
          `Failed to read last candle for ${symbol}: ${error.message}`,
        );
      }
    }

    for (const symbol of SYMBOL_LIST) {
      if (!lastCloseTimes.has(symbol)) continue;
      this.logger.debug(`Checking data gap for ${symbol}`);

      try {
        const lastCloseTime = lastCloseTimes.get(symbol);
        // Resume from the end of the last stored candle, else the bounded default
        const startTime =
          lastCloseTime !== null ? lastCloseTime + 1 : defaultStart;

        // If gap is larger than 1 minute (60000ms)
        if (now - startTime > 60000) {
          this.logger.log(
            `Gap detected for ${symbol}. Fetching from ${new Date(startTime).toISOString()} to ${new Date(now).toISOString()}`,
          );
          const count = await this.backfillSymbol(
            symbol,
            interval,
            startTime,
            now,
          );
          this.logger.log(`Filled gap for ${symbol} with ${count} records`);
        } else {
          this.logger.log(`Data is up to date for ${symbol}`);
        }
      } catch (error) {
        this.logger.error(
          `Failed to initialize data for ${symbol}: ${error.message}`,
        );
        continue;
      }
    }
  }

  /**
   * Pages through klines and persists every page as it arrives, so memory is
   * bounded by one page and a restart resumes from the last stored candle.
   * Returns the number of candles written.
   */
  async backfillSymbol(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
  ): Promise<number> {
    let total = 0;
    let cursor = startTime;

    while (cursor < endTime) {
      const page = await this.fetchKlinePage(
        symbol,
        interval,
        cursor,
        endTime,
      );
      if (page.length === 0) break;

      await this.marketDataService.insertBulkData(page);
      total += page.length;

      const lastCloseTime = page[page.length - 1].closeTime;
      if (page.length < KLINE_PAGE_LIMIT || lastCloseTime >= endTime) break;
      cursor = lastCloseTime + 1;
      // Yield to the event loop between pages
      await sleep(50);
    }
    return total;
  }

  async fetchKlinePage(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
  ): Promise<IklineData[]> {
    const url = `/api/v3/klines?symbol=${symbol}&interval=${interval}&startTime=${startTime}&endTime=${endTime}&limit=${KLINE_PAGE_LIMIT}`;

    for (let attempt = 0; ; attempt++) {
      try {
        const response = await firstValueFrom(
          this.httpService.get<(string | number)[][]>(url),
        );
        return (response.data ?? []).map((item) => ({
          symbol,
          openTime: item[0] as number,
          closeTime: item[6] as number,
          open: item[1] as string,
          high: item[2] as string,
          low: item[3] as string,
          close: item[4] as string,
          volume: item[5] as string,
        }));
      } catch (error) {
        const status = error?.response?.status;
        if (
          (status === 429 || status === 418) &&
          attempt < MAX_RATE_LIMIT_RETRIES
        ) {
          this.logger.warn(
            `[${symbol}] rate limited (${status}); waiting 2 seconds`,
          );
          await sleep(2000);
          continue;
        }
        this.logger.error(`[${symbol}] => ${error.message}`);
        throw new Error(error.message);
      }
    }
  }
}
