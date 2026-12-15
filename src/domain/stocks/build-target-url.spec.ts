import { BadRequestException } from '@nestjs/common';
import { buildTargetUrl } from './build-target-url';

const base = 'http://stock:8000';

describe('buildTargetUrl', () => {
  it('maps a simple path', () => {
    expect(buildTargetUrl(base, '/api/v1/stocks/market/regime')).toBe(
      'http://stock:8000/api/market/regime',
    );
  });

  it('preserves the query string', () => {
    expect(buildTargetUrl(base, '/api/v1/stocks/company/AAPL?x=1')).toBe(
      'http://stock:8000/api/company/AAPL?x=1',
    );
  });

  it('tolerates a trailing slash on baseUrl', () => {
    expect(buildTargetUrl(base + '/', '/api/v1/stocks/a')).toBe(
      'http://stock:8000/api/a',
    );
  });

  it.each([
    '/api/v1/stocks/../../admin',
    '/api/v1/stocks/%2e%2e/%2e%2e/admin',
    '/api/v1/stocks/a/%2E%2E/b',
    '/api/v1/stocks/./a',
    '/api/v1/stocks/a%5c..%5cb',
    '/api/v1/stocks/%zz',
    '/api/v1/stocks/%2e%2e%2f%2e%2e%2fadmin',
    '/api/v1/stocks/a%2fb',
    '/api/v1/stocks/a%5cb',
  ])('rejects traversal / malformed path %s with 400', (url) => {
    expect(() => buildTargetUrl(base, url)).toThrow(BadRequestException);
  });

  it('rejects urls not under the stocks prefix', () => {
    expect(() => buildTargetUrl(base, '/api/v1/stocksevil/x')).toThrow(
      BadRequestException,
    );
    expect(() => buildTargetUrl(base, '/api/v1/other')).toThrow(
      BadRequestException,
    );
  });

  it('does not treat ".." in the query string as traversal', () => {
    expect(buildTargetUrl(base, '/api/v1/stocks/a?p=../x')).toBe(
      'http://stock:8000/api/a?p=../x',
    );
  });
});
