import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AbsMarketGateway } from './absMarketGateway';
import { MarketDataRepository } from '../market.repository';
import { CandleInterval, IklineData } from '../interface/Ikline';
import { SYMBOL_LIST } from '../constants';
import { IExchangeConfig } from 'src/config/exchange.config';

@Injectable()
export class BinanceWebsocketService
  extends AbsMarketGateway
  implements OnModuleInit
{
  protected readonly logger = new Logger(BinanceWebsocketService.name);
  subscriptionNumber: number;
  symbols: string[];

  constructor(
    config: IExchangeConfig,
    private marketService: MarketDataRepository,
  ) {
    super(config);
    this.logger.log('BinanceWebsocketService Initialized');
    this.symbols = SYMBOL_LIST.flatMap((symbol) => [
      `${symbol.toLowerCase()}@kline_1m`,
      `${symbol.toLowerCase()}@kline_15m`,
    ]);
  }
  onModuleInit() {
    this.connect();
  }

  protected subscribe(): void {
    // update subscription number
    this.subscriptionNumber = 1;
    const subscribeMessage = JSON.stringify({
      method: 'SUBSCRIBE',
      params: this.symbols,
      id: this.subscriptionNumber,
    });
    this.ws.send(subscribeMessage);
  }
  protected unsubscribe(): void {
    const subscribeMessage = JSON.stringify({
      method: 'UNSUBSCRIBE',
      params: this.symbols,
      id: 1,
    });
    this.ws.send(subscribeMessage);
  }

  protected onMessage(data: string): void {
    if (Buffer.isBuffer(data)) {
      const messageString = data.toString('utf8');
      try {
        const jsonData = JSON.parse(messageString);
        if (jsonData.result !== null) {
          if (jsonData.id === this.subscriptionNumber) {
            this.logger.log('Subscribed to Binance Websocket');
          } else if (jsonData.e === 'kline') {
            const interval: CandleInterval =
              jsonData.k.i === '15m' ? '15m' : '1m';
            // Store a candle once, when it closes, so the stored values are
            // final (open/high/low/close/volume of the whole period).
            if (jsonData.k.x !== true) return;
            const marketData: IklineData = {
              symbol: jsonData.s,
              openTime: jsonData.k.t,
              closeTime: jsonData.k.T,
              open: jsonData.k.o,
              high: jsonData.k.h,
              low: jsonData.k.l,
              close: jsonData.k.c,
              volume: jsonData.k.v,
            };

            this.marketService
              .insertData(marketData, interval)
              .then(() => {
                this.logger.debug(
                  `Saved ${interval} kline for ${jsonData.s} (${new Date(jsonData.k.t).toISOString()})`,
                );
              })
              .catch((error) => {
                this.logger.error('Failed to save market data =>  ', error);
              });
          } else {
            this.logger.warn('Unhandled message type');
            this.logger.debug(jsonData);
          }
        }
      } catch (error) {
        console.error(error);
      }
    }
  }
  protected handleError(error: Error): void {
    // connection, transmission, or protocol error
    this.logger.error(`Error in Binance Websocket => ${error.message}`);
  }
}
