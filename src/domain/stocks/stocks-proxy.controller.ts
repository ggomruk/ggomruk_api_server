import { All, Controller, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { StocksProxyService } from './stocks-proxy.service';
import { buildTargetUrl } from './build-target-url';

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);

@Controller('stocks')
export class StocksProxyController {
  constructor(private readonly proxy: StocksProxyService) {}

  @All('*path')
  async handle(@Req() req: Request, @Res() res: Response) {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    const targetUrl = buildTargetUrl(this.proxy.baseUrl, req.originalUrl);
    const method = req.method.toUpperCase();
    const body = BODY_METHODS.has(method) ? req.body : undefined;
    const { status, data, contentType, retryAfter } = await this.proxy.forward(
      method,
      targetUrl,
      userId,
      body,
    );
    if (retryAfter) res.setHeader('Retry-After', retryAfter);
    const isJson = !contentType || /json/i.test(contentType);
    if (isJson && data !== undefined && data !== '') {
      res.status(status).json(data);
    } else if (data === undefined || data === null || data === '') {
      res.status(status).end();
    } else {
      res.status(status).type(contentType).send(data);
    }
  }
}
