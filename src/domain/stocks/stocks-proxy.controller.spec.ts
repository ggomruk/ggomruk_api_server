import { StocksProxyController } from './stocks-proxy.controller';

function mkRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.end = jest.fn().mockReturnValue(res);
  res.type = jest.fn().mockReturnValue(res);
  res.send = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn();
  return res;
}

function run(result: any, method = 'GET', body?: any) {
  const proxy: any = {
    baseUrl: 'http://stock:8000',
    forward: jest.fn().mockResolvedValue(result),
  };
  const ctrl = new StocksProxyController(proxy);
  const res = mkRes();
  const req: any = {
    originalUrl: '/api/v1/stocks/a/b?x=1',
    method,
    body,
    user: { userId: 'u1' },
  };
  return ctrl.handle(req, res).then(() => ({ res, proxy }));
}

describe('StocksProxyController', () => {
  it('passes JSON through and forwards user id / url', async () => {
    const { res, proxy } = await run({
      status: 429,
      data: { error: 'quota_exceeded' },
      contentType: 'application/json',
    });
    expect(proxy.forward).toHaveBeenCalledWith(
      'GET',
      'http://stock:8000/api/a/b?x=1',
      'u1',
      undefined,
    );
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json).toHaveBeenCalledWith({ error: 'quota_exceeded' });
  });

  it('passes text through with its content-type', async () => {
    const { res } = await run({
      status: 200,
      data: '<h1>hi</h1>',
      contentType: 'text/html; charset=utf-8',
    });
    expect(res.type).toHaveBeenCalledWith('text/html; charset=utf-8');
    expect(res.send).toHaveBeenCalledWith('<h1>hi</h1>');
    expect(res.json).not.toHaveBeenCalled();
  });

  it('ends an empty 200 without a body', async () => {
    const { res } = await run({ status: 200, data: '', contentType: 'text/plain' });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.end).toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it('forwards Retry-After on 429', async () => {
    const { res } = await run({
      status: 429,
      data: { error: 'quota_exceeded' },
      contentType: 'application/json',
      retryAfter: '30',
    });
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '30');
  });

  it('sends body only for POST', async () => {
    const { proxy } = await run({ status: 200, data: {} }, 'POST', { a: 1 });
    expect(proxy.forward.mock.calls[0][3]).toEqual({ a: 1 });
  });

  it('returns 401 unauthorized without forwarding when userId is missing', async () => {
    const proxy: any = { baseUrl: 'http://stock:8000', forward: jest.fn() };
    const ctrl = new StocksProxyController(proxy);
    const res = mkRes();
    await ctrl.handle(
      { originalUrl: '/api/v1/stocks/a', method: 'GET', user: {} } as any,
      res,
    );
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'unauthorized' });
    expect(proxy.forward).not.toHaveBeenCalled();
  });
});
