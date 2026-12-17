import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MarketDataRepository } from '../market.repository';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { CandleInterval, IklineData } from '../interface/Ikline';
import { SYMBOL_LIST } from '../constants';
import { sleep } from 'src/utils/sleep';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const KLINE_PAGE_LIMIT = 1000;
const DEFAULT_BACKFILL_DAYS = 30;
const DEFAULT_15M_BACKFILL_DAYS = 365;
const INTERVAL_MS: Record<CandleInterval, number> = {
  '1m': MINUTE_MS,
  '15m': 15 * MINUTE_MS,
};
const MAX_RATE_LIMIT_RETRIES = 5;
const DEFAULT_RETRY_AFTER_MS = 2000;
const MAX_RETRY_AFTER_MS = 60 * 1000;

/**
 * Binance answers 418 when this IP is banned for ignoring 429s. Every further
 * request lengthens the ban, so a 418 must stop the whole backfill.
 */
export class BinanceBanError extends Error {
  constructor(readonly retryAfterSeconds: number | null) {
    super(
      `Binance banned this IP (418)${retryAfterSeconds ? `; retry after ${retryAfterSeconds}s` : ''}`,
    );
    this.name = 'BinanceBanError';
  }
}

function retryAfterSeconds(error: any): number | null {
  const raw = Number(error?.response?.headers?.['retry-after']);
  return Number.isFinite(raw) && raw > 0 ? raw : null;
}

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

  /** Days of 15m history to keep filled (long-term backtest data). */
  get backfill15mDays(): number {
    const raw = Number(this.configService.get('INGEST_15M_BACKFILL_DAYS'));
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_15M_BACKFILL_DAYS;
  }

  private windowDays(interval: CandleInterval): number {
    return interval === '15m' ? this.backfill15mDays : this.backfillDays;
  }

  async initializeData() {
    const now = Date.now();

    for (const symbol of SYMBOL_LIST) {
      for (const interval of ['1m', '15m'] as CandleInterval[]) {
        this.logger.debug(`Checking data gaps for ${symbol}`);
        try {
          const gaps = await this.findGaps(symbol, now, interval);
          if (gaps.length === 0) {
            this.logger.log(`Data is up to date for ${symbol}`);
            continue;
          }
          let count = 0;
          for (const [from, to] of gaps) {
            this.logger.log(
              `Gap detected for ${symbol}. Fetching from ${new Date(from).toISOString()} to ${new Date(to).toISOString()}`,
            );
            count += await this.backfillSymbol(symbol, interval, from, to);
          }
          this.logger.log(
            `Filled ${gaps.length} gap(s) for ${symbol} with ${count} records`,
          );
        } catch (error) {
          if (error instanceof BinanceBanError) {
            this.logger.error(
              `Stopping backfill for all symbols: ${error.message}. Restart the API after the ban expires.`,
            );
            return;
          }
          this.logger.error(
            `Failed to initialize data for ${symbol}: ${error.message}`,
          );
          continue;
        }
      }
    }
  }

  /**
   * Returns every missing 1m range for `symbol` up to `now` as [from, to]
   * epoch-ms pairs. Scanning for holes, instead of resuming after the newest
   * candle, means candles the live websocket wrote during an interrupted
   * backfill cannot hide the hole behind them.
   *
   * The scan covers the last INGEST_BACKFILL_DAYS. If older candles exist
   * (e.g. a restored dump), it starts right after the newest of them so the
   * stretch between that dump and the window is filled too.
   */
  async findGaps(
    symbol: string,
    now: number,
    interval: CandleInterval = '1m',
  ): Promise<[number, number][]> {
    const step = INTERVAL_MS[interval];
    const windowStart = now - this.windowDays(interval) * DAY_MS;
    const older = await this.marketDataService.getLastKlineBefore(
      symbol,
      new Date(windowStart),
      interval,
    );
    const scanStart = older
      ? new Date(older.closeTime).getTime() + 1
      : windowStart;

    const gaps: [number, number][] = [];
    let expected = scanStart;
    for await (const openTime of this.marketDataService.streamOpenTimes(
      symbol,
      new Date(scanStart),
      interval,
    )) {
      if (openTime - expected >= step) gaps.push([expected, openTime - 1]);
      expected = Math.max(expected, openTime + step);
    }
    if (now - expected > step) gaps.push([expected, now]);
    return gaps;
  }

  /**
   * Pages through klines and persists every page as it arrives, so memory is
   * bounded by one page and a restart resumes from the last stored candle.
   * Returns the number of candles written.
   */
  async backfillSymbol(
    symbol: string,
    interval: CandleInterval,
    startTime: number,
    endTime: number,
  ): Promise<number> {
    let total = 0;
    let cursor = startTime;

    while (cursor < endTime) {
      const page = await this.fetchKlinePage(symbol, interval, cursor, endTime);
      if (page.length === 0) break;

      await this.marketDataService.insertBulkData(page, interval);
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
        if (status === 418) {
          throw new BinanceBanError(retryAfterSeconds(error));
        }
        if (status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
          const seconds = retryAfterSeconds(error);
          const waitMs = Math.min(
            seconds ? seconds * 1000 : DEFAULT_RETRY_AFTER_MS,
            MAX_RETRY_AFTER_MS,
          );
          this.logger.warn(
            `[${symbol}] rate limited (429); waiting ${waitMs / 1000} seconds`,
          );
          await sleep(waitMs);
          continue;
        }
        this.logger.error(`[${symbol}] => ${error.message}`);
        throw new Error(error.message);
      }
    }
  }
}
