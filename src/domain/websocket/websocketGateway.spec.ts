jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

import { WebsocketGateway } from './websocketGateway';

describe('WebsocketGateway backtest:subscribe', () => {
  let gateway: WebsocketGateway;
  let jwtService: { verify: jest.Mock };

  const makeClient = (id: string, token?: string) => ({
    id,
    handshake: { address: '127.0.0.1', auth: token ? { token } : {}, headers: {} },
    emit: jest.fn(),
  });

  beforeEach(() => {
    jwtService = { verify: jest.fn() };
    gateway = new WebsocketGateway(
      {} as any,
      {} as any,
      jwtService as any,
      { get: jest.fn().mockReturnValue('secret') } as any,
    );
  });

  it('rejects an unauthenticated socket and does not add it to the user set', () => {
    const client = makeClient('s1');
    gateway.handleConnection(client as any);
    gateway.handleBacktestSubscribe({ userId: 'u1' }, client as any);
    expect(client.emit).toHaveBeenCalledWith('error', {
      message: 'Authentication required',
    });
    expect((gateway as any).userSockets.has('u1')).toBe(false);
  });

  it('rejects a socket authenticated as u1 subscribing as u2', () => {
    jwtService.verify.mockReturnValue({ sub: 'u1' });
    const client = makeClient('s1', 'tok');
    gateway.handleConnection(client as any);
    gateway.handleBacktestSubscribe({ userId: 'u2' }, client as any);
    expect(client.emit).toHaveBeenCalledWith('error', {
      message: "Not authorized to subscribe to this user's updates",
    });
    expect((gateway as any).userSockets.has('u2')).toBe(false);
  });

  it('accepts a socket authenticated as u1 subscribing as u1', () => {
    jwtService.verify.mockReturnValue({ sub: 'u1' });
    const client = makeClient('s1', 'tok');
    gateway.handleConnection(client as any);
    gateway.handleBacktestSubscribe({ userId: 'u1' }, client as any);
    expect(client.emit).toHaveBeenCalledWith(
      'backtest:subscribed',
      expect.objectContaining({ userId: 'u1' }),
    );
    expect((gateway as any).userSockets.get('u1').has('s1')).toBe(true);
  });
});
