export interface IklineData {
  openTime: number;
  closeTime: number;
  symbol: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

/** Candle intervals stored in MongoDB: 1m in `markets`, 15m in `markets_15m`. */
export type CandleInterval = '1m' | '15m';
