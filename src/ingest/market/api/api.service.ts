import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MarketDataRepository } from '../market.repository';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { IklineData } from '../interface/Ikline';
import { SYMBOL_LIST } from '../constants';
import { sleep } from 'src/utils/sleep';

const MINUTE_MS = 60 * 1000;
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

    for (const symbol of SYMBOL_LIST) {
      this.logger.debug(`Checking data gaps for ${symbol}`);
      try {
        const gaps = await this.findGaps(symbol, now);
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
        this.logger.error(
          `Failed to initialize data for ${symbol}: ${error.message}`,
        );
        continue;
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
  async findGaps(symbol: string, now: number): Promise<[number, number][]> {
    const windowStart = now - this.backfillDays * DAY_MS;
    const older = await this.marketDataService.getLastKlineBefore(
      symbol,
      new Date(windowStart),
    );
    const scanStart = older
      ? new Date(older.closeTime).getTime() + 1
      : windowStart;

    const gaps: [number, number][] = [];
    let expected = scanStart;
    for await (const openTime of this.marketDataService.streamOpenTimes(
      symbol,
      new Date(scanStart),
    )) {
      if (openTime - expected >= MINUTE_MS) gaps.push([expected, openTime - 1]);
      expected = Math.max(expected, openTime + MINUTE_MS);
    }
    if (now - expected > MINUTE_MS) gaps.push([expected, now]);
    return gaps;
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
