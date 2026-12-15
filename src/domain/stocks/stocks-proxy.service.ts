import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { IStockConfig } from '../../config/stock.config';

export interface ProxyResult {
  status: number;
  data: unknown;
  contentType?: string;
  retryAfter?: string;
}

@Injectable()
export class StocksProxyService {
  private readonly logger = new Logger(StocksProxyService.name);

  constructor(private readonly configService: ConfigService) {}

  get baseUrl(): string {
    return this.configService.get<IStockConfig>('stock').apiUrl;
  }

  async forward(
    method: string,
    targetUrl: string,
    userId: string,
    body?: unknown,
  ): Promise<ProxyResult> {
    const secret = this.configService.get<IStockConfig>('stock').internalSecret;
    const headers: Record<string, string> = {
      'X-Internal-Secret': secret,
      'X-User-Id': String(userId),
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    try {
      const res = await axios.request({
        method,
        url: targetUrl,
        headers,
        data: body,
        // Must exceed the stock service's own 45s upstream (httpx) timeout.
        timeout: 50_000,
        maxContentLength: 5 * 1024 * 1024,
        maxBodyLength: 5 * 1024 * 1024,
        maxRedirects: 0,
        validateStatus: () => true,
      });
      const h = res.headers ?? {};
      const result: ProxyResult = { status: res.status, data: res.data };
      if (h['content-type']) result.contentType = String(h['content-type']);
      if (h['retry-after']) result.retryAfter = String(h['retry-after']);
      return result;
    } catch (err) {
      const e = err as { code?: string; message?: string };
      if (e?.code === 'ECONNABORTED' || e?.code === 'ETIMEDOUT' || /timeout/i.test(e?.message ?? '')) {
        this.logger.error(`Stock service request timed out: ${e?.message}`);
        return { status: 504, data: { error: 'stock_service_timeout' } };
      }
      this.logger.error(
        `Stock service request failed: ${(err as Error)?.message}`,
      );
      return { status: 502, data: { error: 'stock_service_unavailable' } };
    }
  }
}
