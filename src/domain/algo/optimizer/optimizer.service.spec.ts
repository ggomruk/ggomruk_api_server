import { Test, TestingModule } from '@nestjs/testing';
import { OptimizerService } from './optimizer.service';
import { BacktestService } from '../backtest/backtest.service';
import { BacktestPubSubService } from 'src/domain/redis/messageQueue/backtest-pubsub.service';
import { OptimizationTaskService } from './service/optimizationTask.service';
import { OptimizationResultService } from './service/optimizationResult.service';
import { OptimizeStrategyDTO } from './dto/optimize-strategy.dto';

describe('OptimizerService', () => {
  let service: OptimizerService;
  let backtestService: BacktestService;
  let pubSubService: BacktestPubSubService;
  let taskService: OptimizationTaskService;
  let resultService: OptimizationResultService;

  const mockBacktestService = {
    getBacktestById: jest.fn(),
    getBacktestDetailedResult: jest.fn(),
  };

  const mockPubSubService = {
    onOptimizationComplete: jest.fn(),
    publishOptimizationTask: jest.fn(),
  };

  const mockTaskService = {
    createOptimizationTask: jest.fn(),
    updateOptimizationStatus: jest.fn(),
    getOptimizationTask: jest.fn(),
    getUserOptimizationTasks: jest.fn(),
  };

  const mockResultService = {
    getOptimizationResult: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OptimizerService,
        { provide: BacktestService, useValue: mockBacktestService },
        { provide: BacktestPubSubService, useValue: mockPubSubService },
        { provide: OptimizationTaskService, useValue: mockTaskService },
        { provide: OptimizationResultService, useValue: mockResultService },
      ],
    }).compile();

    service = module.get<OptimizerService>(OptimizerService);
    backtestService = module.get<BacktestService>(BacktestService);
    pubSubService = module.get<BacktestPubSubService>(BacktestPubSubService);
    taskService = module.get<OptimizationTaskService>(OptimizationTaskService);
    resultService = module.get<OptimizationResultService>(
      OptimizationResultService,
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('optimizeStrategy', () => {
    const dto: OptimizeStrategyDTO = {
      symbol: 'BTCUSDT',
      interval: '1h',
      startDate: new Date().toISOString(),
      endDate: new Date().toISOString(),
      strategies: [
        {
          id: 'rsi-1',
          type: 'rsi',
          parameters: [{ name: 'period', min: 10, max: 20, step: 2 }],
        },
      ],
      metric: 'sharpe' as const,
    };
    const userId = 'user-1';

    it('should create task and publish to redis', async () => {
      mockTaskService.createOptimizationTask.mockResolvedValue({});
      mockPubSubService.publishOptimizationTask.mockResolvedValue({});

      const result = await service.optimizeStrategy(dto, userId);

      expect(mockTaskService.createOptimizationTask).toHaveBeenCalled();
      expect(mockPubSubService.publishOptimizationTask).toHaveBeenCalled();
      expect(result).toHaveProperty('optimizationId');
    });

    it('should handle redis publish error', async () => {
      mockTaskService.createOptimizationTask.mockResolvedValue({});
      mockPubSubService.publishOptimizationTask.mockRejectedValue(
        new Error('Redis Error'),
      );

      await expect(service.optimizeStrategy(dto, userId)).rejects.toThrow(
        'Redis Error',
      );
      expect(mockTaskService.updateOptimizationStatus).toHaveBeenCalledWith(
        expect.any(String),
        'failed',
        undefined,
        'Redis Error',
      );
    });
  });

  describe('getOptimizationStatus', () => {
    it('should return null if task not found', async () => {
      mockTaskService.getOptimizationTask.mockResolvedValue(null);
      const result = await service.getOptimizationStatus('opt-1');
      expect(result).toBeNull();
    });

    it('should return task without result if running', async () => {
      mockTaskService.getOptimizationTask.mockResolvedValue({
        optimizationId: 'opt-1',
        status: 'running',
        params: {},
      });

      const result = await service.getOptimizationStatus('opt-1');
      expect(result.status).toBe('running');
      expect(result.result).toBeNull();
    });

    it('should return task with result if completed', async () => {
      mockTaskService.getOptimizationTask.mockResolvedValue({
        optimizationId: 'opt-1',
        status: 'completed',
        resultId: 'res-1',
        params: {},
      });
      mockResultService.getOptimizationResult.mockResolvedValue({
        data: 'result',
      });

      const result = await service.getOptimizationStatus('opt-1');
      expect(result.status).toBe('completed');
      expect(result.result).toEqual({ data: 'result' });
    });
  });

  describe('compareStrategies', () => {
    it('should return comparison data', async () => {
      const backtestStub = {
        _id: 'bt-1',
        backtestParams: {},
        result: { resultId: 'res-1' },
      };
      mockBacktestService.getBacktestById.mockResolvedValue(backtestStub);
      // detailed result lives in the backtestResults collection;
      // cstrategy 1.1 is a cumulative multiple, i.e. +10%
      mockBacktestService.getBacktestDetailedResult.mockResolvedValue({
        result: {
          levered_performance: { cstrategy: 1.1 },
          performance: { win_rate: 0.6 },
        },
      });

      const result = await service.compareStrategies({ backtestIds: ['bt-1'] });
      expect(result.comparison).toHaveLength(1);
      expect(result.comparison[0].metrics.total_return).toBeCloseTo(10);
      expect(result.comparison[0].metrics.win_rate).toBeCloseTo(60);
    });

    it('ranks the smaller max drawdown as best', async () => {
      mockBacktestService.getBacktestById.mockImplementation(async (id) => ({
        _id: id,
        backtestParams: {},
        result: { resultId: `res-${id}` },
      }));
      mockBacktestService.getBacktestDetailedResult.mockImplementation(
        async (resultId) => ({
          result: {
            levered_performance: { cstrategy: 1 },
            // bt-deep lost 90% from peak, bt-shallow 40%
            performance: {
              max_drawdown: resultId === 'res-bt-deep' ? -0.9 : -0.4,
            },
          },
        }),
      );

      const result = await service.compareStrategies({
        backtestIds: ['bt-deep', 'bt-shallow'],
        metrics: ['max_drawdown'],
      } as any);
      expect(result.summary.bestOverall.backtestId).toBe('bt-shallow');
    });
  });
});
