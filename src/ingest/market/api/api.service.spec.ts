import { of, throwError } from 'rxjs';
import { ApiService, BinanceBanError, KLINE_PAGE_LIMIT } from './api.service';
import { SYMBOL_LIST } from '../constants';

jest.mock('src/utils/sleep', () => ({
  sleep: jest.fn().mockResolvedValue(undefined),
}));

const DAY = 24 * 60 * 60 * 1000;

function row(openTime: number) {
  return [openTime, '1', '2', '0.5', '1.5', '10', openTime + 59999];
}
function page(start: number, n: number) {
  return Array.from({ length: n }, (_, i) => row(start + i * 60000));
}

function build(
  opts: { env?: any; older?: any; stored?: number[]; pages?: any[][] } = {},
) {
  const repo: any = {
    getLastKlineBefore: jest.fn().mockResolvedValue(opts.older ?? null),
    streamOpenTimes: jest.fn(async function* (_s: string, from: Date) {
      for (const t of opts.stored ?? []) if (t >= from.getTime()) yield t;
    }),
    insertBulkData: jest.fn().mockResolvedValue(undefined),
  };
  const get = jest.fn();
  (opts.pages ?? []).forEach((p) =>
    get.mockReturnValueOnce(of({ status: 200, data: p })),
  );
  get.mockReturnValue(of({ status: 200, data: [] }));
  const http: any = { get };
  const config: any = { get: jest.fn((k: string) => opts.env?.[k]) };
  return { svc: new ApiService(repo, http, config), repo, http };
}

describe('ApiService backfill', () => {
  it('inserts each page as it arrives (bounded memory) and pages forward', async () => {
    const start = 1_700_000_000_000;
    const end = start + 2500 * 60000;
    const { svc, repo, http } = build({
      pages: [
        page(start, KLINE_PAGE_LIMIT),
        page(start + 1000 * 60000, KLINE_PAGE_LIMIT),
        page(start + 2000 * 60000, 500),
      ],
    });
    const total = await svc.backfillSymbol('BTCUSDT', '1m', start, end);
    expect(total).toBe(2500);
    expect(repo.insertBulkData).toHaveBeenCalledTimes(3);
    expect(repo.insertBulkData.mock.calls.map((c) => c[0].length)).toEqual([
      1000, 1000, 500,
    ]);
    // second request starts right after the first page's last close time
    expect(http.get.mock.calls[1][0]).toContain(
      `startTime=${start + 1000 * 60000 - 1 + 1}`,
    );
  });

  it('does not throw on an empty response and writes nothing', async () => {
    const { svc, repo } = build({ pages: [[]] });
    await expect(
      svc.backfillSymbol('BTCUSDT', '1m', 0, 10 * 60000),
    ).resolves.toBe(0);
    expect(repo.insertBulkData).not.toHaveBeenCalled();
  });

  it('resumes after the newest candle older than the window (restored dump)', async () => {
    const lastClose = Date.now() - 40 * DAY;
    const { svc, http } = build({ older: { closeTime: new Date(lastClose) } });
    await svc.initializeData();
    const first = http.get.mock.calls[0][0] as string;
    expect(first).toContain(`startTime=${lastClose + 1}`);
  });

  it('uses INGEST_BACKFILL_DAYS for the default start when no candle exists', async () => {
    const { svc, http } = build({ env: { INGEST_BACKFILL_DAYS: 2 } });
    const before = Date.now();
    await svc.initializeData();
    const url = http.get.mock.calls[0][0] as string;
    const start = Number(/startTime=(\d+)/.exec(url)[1]);
    expect(start).toBeGreaterThanOrEqual(before - 2 * DAY - 1000);
    expect(start).toBeLessThanOrEqual(Date.now() - 2 * DAY + 1000);
    // one 1m and one 15m backfill request per symbol
    expect(http.get).toHaveBeenCalledTimes(SYMBOL_LIST.length * 2);
  });

  it('initializeData backfills 15m for INGEST_15M_BACKFILL_DAYS', async () => {
    const { svc, http, repo } = build({
      env: { INGEST_15M_BACKFILL_DAYS: 365 },
    });
    const before = Date.now();
    await svc.initializeData();
    const urls = http.get.mock.calls
      .map((c) => c[0] as string)
      .filter((u) => u.includes('interval=15m'));
    expect(urls).toHaveLength(SYMBOL_LIST.length);
    const start = Number(/startTime=(\d+)/.exec(urls[0])[1]);
    expect(start).toBeGreaterThanOrEqual(before - 365 * DAY - 1000);
    expect(start).toBeLessThanOrEqual(Date.now() - 365 * DAY + 1000);
    expect(repo.getLastKlineBefore).toHaveBeenCalledWith(
      'BTCUSDT',
      expect.any(Date),
      '15m',
    );
  });

  it('finds 15m gaps with a 15-minute step', async () => {
    const now = 1_700_000_000_000;
    const Q = 15 * 60000;
    const start = now - 1 * DAY;
    const stored = Array.from({ length: 96 }, (_, i) => start + i * Q).filter(
      (_, i) => i !== 10,
    );
    const { svc } = build({ env: { INGEST_15M_BACKFILL_DAYS: 1 }, stored });
    const gaps = await svc.findGaps('BTCUSDT', now, '15m');
    expect(gaps).toEqual([[start + 10 * Q, start + 11 * Q - 1]]);
  });

  describe('findGaps', () => {
    const MIN = 60000;
    const now = 1_800_000_000_000 - (1_800_000_000_000 % MIN);
    const windowStart = now - 30 * DAY;

    it('finds the hole hidden behind live candles after an interrupted backfill', async () => {
      // backfill wrote the first 100 minutes, then the process restarted; the
      // live websocket kept writing the last 10 minutes before now.
      const backfilled = Array.from(
        { length: 100 },
        (_, i) => windowStart + i * MIN,
      );
      const live = Array.from({ length: 10 }, (_, i) => now - (10 - i) * MIN);
      const { svc } = build({ stored: [...backfilled, ...live] });
      const gaps = await svc.findGaps('BTCUSDT', now);
      expect(gaps).toEqual([[windowStart + 100 * MIN, now - 10 * MIN - 1]]);
    });

    it('reports nothing when the window is contiguous up to now', async () => {
      const all = Array.from(
        { length: 30 * 24 * 60 },
        (_, i) => windowStart + i * MIN,
      );
      const { svc } = build({ stored: all });
      expect(await svc.findGaps('BTCUSDT', now)).toEqual([]);
    });

    it('reports the whole window on an empty database', async () => {
      const { svc } = build();
      expect(await svc.findGaps('BTCUSDT', now)).toEqual([[windowStart, now]]);
    });

    it('finds several interior holes', async () => {
      // anchor the scan with a candle just before t(0)
      const t = (m: number) => now - 40 * DAY + m * MIN;
      const stored = [0, 1, 2, 5, 6, 9].map(t);
      const { svc } = build({
        stored,
        older: { closeTime: new Date(t(0) - 1) },
      });
      const gaps = await svc.findGaps('BTCUSDT', t(10));
      expect(gaps).toEqual([
        [t(3), t(5) - 1],
        [t(7), t(9) - 1],
      ]);
    });
  });

  it('defaults to 30 days when unset', () => {
    expect(build().svc.backfillDays).toBe(30);
  });

  it('retries on 429 then succeeds; gives up on other errors per symbol', async () => {
    const { svc, http } = build();
    http.get.mockReset();
    http.get
      .mockReturnValueOnce(
        throwError(() =>
          Object.assign(new Error('rl'), { response: { status: 429 } }),
        ),
      )
      .mockReturnValueOnce(of({ status: 200, data: page(0, 2) }));
    expect(await svc.fetchKlinePage('BTCUSDT', '1m', 0, 1e9)).toHaveLength(2);
    http.get.mockReturnValue(throwError(() => new Error('boom')));
    await expect(svc.fetchKlinePage('BTCUSDT', '1m', 0, 1e9)).rejects.toThrow(
      'boom',
    );
  });

  it('waits for Retry-After on 429 (capped at 60s)', async () => {
    const { sleep } = jest.requireMock('src/utils/sleep');
    const { svc, http } = build();
    http.get.mockReset();
    sleep.mockClear();
    http.get
      .mockReturnValueOnce(
        throwError(() =>
          Object.assign(new Error('rl'), {
            response: { status: 429, headers: { 'retry-after': '7' } },
          }),
        ),
      )
      .mockReturnValueOnce(
        throwError(() =>
          Object.assign(new Error('rl'), {
            response: { status: 429, headers: { 'retry-after': '9999' } },
          }),
        ),
      )
      .mockReturnValueOnce(of({ status: 200, data: page(0, 1) }));
    await svc.fetchKlinePage('BTCUSDT', '1m', 0, 1e9);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([7000, 60000]);
  });

  it('does not retry a 418 IP ban', async () => {
    const { svc, http } = build();
    http.get.mockReset();
    http.get.mockReturnValue(
      throwError(() =>
        Object.assign(new Error('banned'), {
          response: { status: 418, headers: { 'retry-after': '120' } },
        }),
      ),
    );
    await expect(
      svc.fetchKlinePage('BTCUSDT', '1m', 0, 1e9),
    ).rejects.toBeInstanceOf(BinanceBanError);
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  it('stops the whole backfill on a 418 instead of moving to the next symbol', async () => {
    const { svc, http } = build();
    http.get.mockReset();
    http.get.mockReturnValue(
      throwError(() =>
        Object.assign(new Error('banned'), { response: { status: 418 } }),
      ),
    );
    await svc.initializeData();
    expect(http.get).toHaveBeenCalledTimes(1);
  });
});
