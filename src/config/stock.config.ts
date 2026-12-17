import { registerAs } from '@nestjs/config';

export interface IStockConfig {
  apiUrl: string;
  internalSecret: string;
}

/**
 * Internal stock service (FastAPI). INTERNAL_API_SECRET must equal the
 * stock service's value.
 */
export default registerAs(
  'stock',
  (): IStockConfig => ({
    apiUrl: process.env.STOCK_API_URL || 'http://stock:8000',
    internalSecret: process.env.INTERNAL_API_SECRET || '',
  }),
);
