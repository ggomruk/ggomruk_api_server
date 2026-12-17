import { BinanceWebsocketService } from './binance.service';
import { SYMBOL_LIST } from '../constants';

function kline(interval: '1m' | '15m', closed: boolean, t = 1_700_000_000_000) {
  return Buffer.from(
    JSON.stringify({
      e: 'kline',
      s: 'BTCUSDT',
      k: {
        t,
        T: t + 1,
        i: interval,
        x: closed,
        o: '1',
        h: '2',
        l: '0.5',
        c: '1.5',
        v: '10',
      },
    }),
  );
}

function build() {
  const repo: any = { insertData: jest.fn().mockResolvedValue(undefined) };
  const svc = new BinanceWebsocketService(
    { wsUrl: 'ws://x', name: 'binance' } as any,
    repo,
  );
  svc.subscriptionNumber = 1; // as after subscribe(), which always runs first
  return { svc, repo };
}

describe('BinanceWebsocketService', () => {
  it('subscribes to both 1m and 15m streams for every symbol', () => {
    const { svc } = build();
    expect(svc.symbols).toEqual(
      SYMBOL_LIST.flatMap((s) => [
        `${s.toLowerCase()}@kline_1m`,
        `${s.toLowerCase()}@kline_15m`,
      ]),
    );
  });

  it('stores a closed 15m kline in markets_15m', async () => {
    const { svc, repo } = build();
    (svc as any).onMessage(kline('15m', true));
    await Promise.resolve();
    expect(repo.insertData).toHaveBeenCalledWith(
      expect.objectContaining({ symbol: 'BTCUSDT' }),
      '15m',
    );
  });

  it('ignores an unclosed 15m kline', async () => {
    const { svc, repo } = build();
    (svc as any).onMessage(kline('15m', false));
    await Promise.resolve();
    expect(repo.insertData).not.toHaveBeenCalled();
  });

  it('stores a closed 1m kline in markets', async () => {
    const { svc, repo } = build();
    (svc as any).onMessage(kline('1m', true));
    await Promise.resolve();
    expect(repo.insertData).toHaveBeenCalledWith(
      expect.objectContaining({ symbol: 'BTCUSDT' }),
      '1m',
    );
  });

  it('ignores an unclosed 1m kline (stores final values, not the first tick)', async () => {
    const { svc, repo } = build();
    (svc as any).onMessage(kline('1m', false));
    await Promise.resolve();
    expect(repo.insertData).not.toHaveBeenCalled();
  });
});
