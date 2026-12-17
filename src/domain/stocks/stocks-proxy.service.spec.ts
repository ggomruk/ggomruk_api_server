import axios from 'axios';
import { StocksProxyService } from './stocks-proxy.service';

jest.mock('axios');
const mocked = axios as jest.Mocked<typeof axios>;

const config = {
  get: jest.fn().mockReturnValue({
    apiUrl: 'http://stock:8000',
    internalSecret: 's3cret',
  }),
} as any;

describe('StocksProxyService.forward', () => {
  let svc: StocksProxyService;
  beforeEach(() => {
    jest.resetAllMocks();
    config.get.mockReturnValue({
      apiUrl: 'http://stock:8000',
      internalSecret: 's3cret',
    });
    svc = new StocksProxyService(config);
  });

  it('sends internal secret and user id, and only those headers without body', async () => {
    mocked.request.mockResolvedValue({ status: 200, data: { ok: 1 } } as any);
    const r = await svc.forward('GET', 'http://stock:8000/api/x', 'u1');
    expect(r).toEqual({ status: 200, data: { ok: 1 } });
    const opts = mocked.request.mock.calls[0][0] as any;
    expect(opts.headers).toEqual({
      'X-Internal-Secret': 's3cret',
      'X-User-Id': 'u1',
    });
    expect(opts.validateStatus(500)).toBe(true);
    expect(opts.timeout).toBe(50000);
    expect(opts.maxContentLength).toBe(5 * 1024 * 1024);
    expect(opts.url).toBe('http://stock:8000/api/x');
  });

  it('adds Content-Type and body when a body is given', async () => {
    mocked.request.mockResolvedValue({ status: 201, data: {} } as any);
    await svc.forward('POST', 'http://stock:8000/api/x', 'u1', { a: 1 });
    const opts = mocked.request.mock.calls[0][0] as any;
    expect(opts.headers['Content-Type']).toBe('application/json');
    expect(opts.data).toEqual({ a: 1 });
  });

  it('passes upstream 429 status and body through unchanged', async () => {
    const body = { error: 'quota_exceeded', kind: 'x', limit: 5, resetsAt: 't' };
    mocked.request.mockResolvedValue({ status: 429, data: body } as any);
    expect(await svc.forward('GET', 'u', 'u1')).toEqual({
      status: 429,
      data: body,
    });
  });

  it('passes upstream 500 status and body through unchanged', async () => {
    const body = { detail: 'boom' };
    mocked.request.mockResolvedValue({ status: 500, data: body } as any);
    expect(await svc.forward('GET', 'u', 'u1')).toEqual({
      status: 500,
      data: body,
    });
  });

  it('maps ECONNREFUSED to 502 stock_service_unavailable', async () => {
    mocked.request.mockRejectedValue(
      Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
    );
    expect(await svc.forward('GET', 'u', 'u1')).toEqual({
      status: 502,
      data: { error: 'stock_service_unavailable' },
    });
  });

  it('maps timeout (ECONNABORTED) to 504 stock_service_timeout', async () => {
    mocked.request.mockRejectedValue(
      Object.assign(new Error('timeout of 50000ms exceeded'), {
        code: 'ECONNABORTED',
      }),
    );
    expect(await svc.forward('GET', 'u', 'u1')).toEqual({
      status: 504,
      data: { error: 'stock_service_timeout' },
    });
  });

  it('returns content-type and retry-after from upstream', async () => {
    mocked.request.mockResolvedValue({
      status: 429,
      data: 'slow down',
      headers: { 'content-type': 'text/plain', 'retry-after': '12' },
    } as any);
    expect(await svc.forward('GET', 'u', 'u1')).toEqual({
      status: 429,
      data: 'slow down',
      contentType: 'text/plain',
      retryAfter: '12',
    });
  });
});
