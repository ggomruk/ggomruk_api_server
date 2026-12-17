import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Market15mSchema,
  MarketSchema,
} from 'src/domain/market/schemas/market.schema';
import { BinanceWebsocketService } from './websocket/binance.service';
import { ConfigService } from '@nestjs/config';
import { MarketDataRepository } from './market.repository';
import { HttpModule } from '@nestjs/axios';
import { ApiService } from './api/api.service';
import {
  IExchangeConfig,
  ExchangeConfigList,
} from 'src/config/exchange.config';

const getConfig = (exchangeName: string, configService: ConfigService) => {
  const exchangeConfig: IExchangeConfig =
    configService.get<IExchangeConfig>('exchange');
  if (exchangeConfig?.name === exchangeName) {
    return exchangeConfig;
  }
  return undefined;
};

const serviceProviders = [
  MarketDataRepository,
  ApiService,
  {
    provide: BinanceWebsocketService,
    useFactory: (
      configService: ConfigService,
      marketService: MarketDataRepository,
    ) => {
      const binanceConfig = getConfig('binance', configService);
      if (!binanceConfig) throw new Error('Unable to find binance config');
      return new BinanceWebsocketService(binanceConfig, marketService);
    },
    inject: [ConfigService, MarketDataRepository],
  },
];

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: 'Market', schema: MarketSchema },
      { name: 'Market15m', schema: Market15mSchema },
    ]),
    HttpModule.registerAsync({
      useFactory: async (configService: ConfigService) => {
        const binanceConfig = getConfig('binance', configService);
        if (!binanceConfig) throw new Error('Unable to find binance config');
        return {
          baseURL: binanceConfig.baseUrl,
          timeout: 5000,
          maxRedirects: 5,
        };
      },
      inject: [ConfigService],
    }),
  ],
  providers: serviceProviders,
})
export class MarketIngestModule {}
