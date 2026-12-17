import { BadRequestException } from '@nestjs/common';

const PREFIX = '/api/v1/stocks';

/**
 * Maps `/api/v1/stocks/<rest>?<qs>` to `${baseUrl}/api/<rest>?<qs>`.
 * Rejects (400) any path containing `.`/`..` segments (also percent-encoded)
 * so the result can never escape the `/api/` prefix.
 */
export function buildTargetUrl(baseUrl: string, originalUrl: string): string {
  if (!originalUrl.startsWith(PREFIX)) {
    throw new BadRequestException('Invalid stocks path');
  }
  const afterPrefix = originalUrl.slice(PREFIX.length);
  const qIndex = afterPrefix.indexOf('?');
  const rawPath = qIndex === -1 ? afterPrefix : afterPrefix.slice(0, qIndex);
  const query = qIndex === -1 ? '' : afterPrefix.slice(qIndex);

  if (rawPath !== '' && !rawPath.startsWith('/')) {
    throw new BadRequestException('Invalid stocks path');
  }

  const rest = rawPath.replace(/^\/+/, '');
  for (const segment of rest.split('/')) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new BadRequestException('Invalid stocks path');
    }
    if (decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\')) {
      throw new BadRequestException('Invalid stocks path');
    }
  }

  const base = baseUrl.replace(/\/+$/, '');
  const target = `${base}/api/${rest}${query}`;
  // Final guard: the resolved URL must stay under /api/ on the same origin.
  let resolved: URL;
  try {
    resolved = new URL(target);
  } catch {
    throw new BadRequestException('Invalid stocks path');
  }
  if (
    resolved.origin !== new URL(base).origin ||
    !resolved.pathname.startsWith('/api/')
  ) {
    throw new BadRequestException('Invalid stocks path');
  }
  return target;
}
