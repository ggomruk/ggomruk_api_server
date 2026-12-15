import { Module } from '@nestjs/common';
import { StocksProxyController } from './stocks-proxy.controller';
import { StocksProxyService } from './stocks-proxy.service';

@Module({
  controllers: [StocksProxyController],
  providers: [StocksProxyService],
})
export class StocksModule {}
