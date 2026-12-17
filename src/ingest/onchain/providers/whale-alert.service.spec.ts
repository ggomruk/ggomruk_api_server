import { WhaleAlertService } from './whale-alert.service';

describe('WhaleAlertService min threshold', () => {
  const build = (min?: number) => {
    const config = {
      get: jest.fn((key: string) =>
        key === 'onchain.minTransactionUsd' ? min : undefined,
      ),
    };
    const service = new WhaleAlertService(config as any);
    const get = jest.fn().mockResolvedValue({ data: { transactions: [] } });
    (service as any).client = { get };
    (service as any).apiKey = 'k';
    return { service, get };
  };

  it('uses the configured MIN_TRANSACTION_USD', async () => {
    const { service, get } = build(123456);
    await service.getTransactions(1, 2);
    expect(get.mock.calls[0][1].params.min_value).toBe(123456);
  });

  it('falls back to 500000 when not configured', async () => {
    const { service, get } = build(undefined);
    await service.getTransactions(1, 2);
    expect(get.mock.calls[0][1].params.min_value).toBe(500000);
  });
});
