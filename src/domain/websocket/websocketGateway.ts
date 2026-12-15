import { Logger, Inject, forwardRef } from '@nestjs/common';
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
  ConnectedSocket,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { BacktestPubSubService } from 'src/domain/redis/messageQueue/backtest-pubsub.service';
import { BacktestService } from 'src/domain/algo/backtest/backtest.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

// Gateway for Websocket to connect between client
@WebSocketGateway({
  namespace: 'ws',
  transports: ['websocket'],
  cors: {
    origin: [
      'http://localhost:3000',
      'http://localhost:3001',
      'https://stratyix.com',
      'https://www.stratyix.com',
      'https://api.stratyix.com',
    ],
    methods: ['GET', 'POST'],
    credentials: true,
  },
})
export class WebsocketGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger: Logger = new Logger(WebsocketGateway.name);

  // Map to track user subscriptions: userId -> Set of socket IDs
  private userSockets: Map<string, Set<string>> = new Map();

  // Map to track authenticated socket -> userId (for security)
  private authenticatedSockets: Map<string, string> = new Map();

  constructor(
    private backtestPubSub: BacktestPubSubService,
    @Inject(forwardRef(() => BacktestService))
    private backtestService: BacktestService,
    private jwtService: JwtService,
    private configService: ConfigService,
  ) {}

  afterInit(server: Server) {
    this.logger.log('Websocket Gateway Initialized on main app server');
    // Subscribe to Redis events and broadcast to connected clients
    this.setupRedisSubscriptions();
  }

  handleConnection(client: Socket, ...args: any[]) {
    this.logger.log(
      `✅ Client connected: ${client.id} from ${client.handshake.address}`,
    );

    // Try to authenticate using JWT from handshake
    const token =
      client.handshake.auth?.token ||
      client.handshake.headers?.authorization?.replace('Bearer ', '');

    if (token) {
      try {
        const jwtSecret =
          this.configService.get('auth.jwtAccessSecret') ||
          process.env.JWT_SECRET;
        const payload = this.jwtService.verify(token, { secret: jwtSecret });
        const authenticatedUserId = payload.sub;
        this.authenticatedSockets.set(client.id, authenticatedUserId);
        this.logger.log(
          `🔐 Client ${client.id} authenticated as user ${authenticatedUserId}`,
        );
      } catch (error) {
        this.logger.warn(
          `🔓 Client ${client.id} has invalid/expired token - will require manual subscription`,
        );
      }
    }
  }

  handleDisconnect(client: Socket) {
    // Clean up authenticated socket mapping
    this.authenticatedSockets.delete(client.id);

    // Find which user this socket belonged to
    let userId: string | null = null;
    this.userSockets.forEach((sockets, uid) => {
      if (sockets.has(client.id)) {
        userId = uid;
      }
    });

    this.logger.log(
      `❌ Client disconnected: ${client.id}${userId ? ` (user: ${userId})` : ' (not subscribed)'}`,
    );

    // Remove client from all user subscriptions
    this.userSockets.forEach((sockets, userId) => {
      sockets.delete(client.id);
      if (sockets.size === 0) {
        this.logger.debug(`No more sockets for user ${userId}`);
        this.userSockets.delete(userId);
      }
    });
  }

  /**
   * Client subscribes to backtest updates for their user ID
   */
  @SubscribeMessage('backtest:subscribe')
  handleBacktestSubscribe(
    @MessageBody() data: { userId: string },
    @ConnectedSocket() client: Socket,
  ): void {
    const { userId } = data;

    if (!userId) {
      this.logger.warn(`Client ${client.id} tried to subscribe without userId`);
      client.emit('error', { message: 'userId is required' });
      return;
    }

    // Security check: Verify the client is authenticated as this user
    const authenticatedUserId = this.authenticatedSockets.get(client.id);
    if (!authenticatedUserId) {
      this.logger.warn(
        `🚨 Security: Unauthenticated client ${client.id} tried to subscribe as ${userId}`,
      );
      client.emit('error', { message: 'Authentication required' });
      return;
    }
    if (authenticatedUserId !== userId) {
      this.logger.warn(
        `🚨 Security: Client ${client.id} authenticated as ${authenticatedUserId} tried to subscribe as ${userId}`,
      );
      client.emit('error', {
        message: "Not authorized to subscribe to this user's updates",
      });
      return;
    }

    // Add client to user's socket set
    if (!this.userSockets.has(userId)) {
      this.userSockets.set(userId, new Set());
    }

    const userSockets = this.userSockets.get(userId);
    if (userSockets) {
      userSockets.add(client.id);
    }

    const totalSockets = userSockets?.size || 0;
    this.logger.log(
      `📡 Client ${client.id} subscribed to backtest updates for user ${userId} (${totalSockets} total sockets)`,
    );
    this.logger.debug(
      `Active user subscriptions: ${JSON.stringify(Array.from(this.userSockets.keys()))}`,
    );
    client.emit('backtest:subscribed', {
      userId,
      socketId: client.id,
      message: 'Subscribed successfully',
    });
  }

  /**
   * Client unsubscribes from backtest updates
   */
  @SubscribeMessage('backtest:unsubscribe')
  handleBacktestUnsubscribe(
    @MessageBody() data: { userId: string },
    @ConnectedSocket() client: Socket,
  ): void {
    const { userId } = data;

    if (this.userSockets.has(userId)) {
      const userSockets = this.userSockets.get(userId);
      if (userSockets) {
        userSockets.delete(client.id);
        if (userSockets.size === 0) {
          this.userSockets.delete(userId);
        }
      }
    }

    this.logger.log(
      `Client ${client.id} unsubscribed from backtest updates for user ${userId}`,
    );
    client.emit('backtest:unsubscribed', { userId });
  }

  /**
   * Setup Redis Pub/Sub subscriptions
   */
  private setupRedisSubscriptions() {
    // Listen for progress updates from Python analytics
    this.backtestPubSub.onProgress((data) => {
      this.logger.debug(
        `Broadcasting progress for backtest ${data.backtestId}: ${data.progress}%`,
      );
      this.broadcastToUser(data.userId, 'backtest:progress', data);
    });

    // Listen for completion events
    this.backtestPubSub.onComplete(async (data) => {
      this.logger.log(
        `Broadcasting completion for backtest ${data.backtestId}`,
      );

      // Update MongoDB with the result
      try {
        await this.backtestService.checkAndUpdateResultIfUidExists(
          data.backtestId,
          {
            status: data.status,
            resultId: data.resultId,
            summary: data.summary,
            error: data.error,
            completedAt: new Date().toISOString(),
          },
        );
        this.logger.log(`Updated backtest ${data.backtestId} in MongoDB`);
      } catch (error) {
        this.logger.error(
          `Failed to update backtest ${data.backtestId}: ${error.message}`,
        );
      }

      this.broadcastToUser(data.userId, 'backtest:complete', data);
    });

    // Listen for error events
    this.backtestPubSub.onError((data) => {
      this.logger.error(`Broadcasting error for backtest ${data.backtestId}`);
      this.broadcastToUser(data.userId, 'backtest:error', data);
    });

    // Listen for optimization progress
    this.backtestPubSub.onOptimizationProgress((data) => {
      this.logger.debug(
        `Broadcasting progress for optimization ${data.optimizationId}: ${data.progress}%`,
      );
      this.broadcastToUser(data.userId, 'optimization:progress', data);
    });

    // Listen for optimization completion
    this.backtestPubSub.onOptimizationComplete((data) => {
      this.logger.log(
        `Broadcasting completion for optimization ${data.optimizationId}`,
      );
      this.broadcastToUser(data.userId, 'optimization:complete', data);
    });

    // Listen for walkforward progress
    this.backtestPubSub.onWalkforwardProgress((data) => {
      this.logger.debug(
        `Broadcasting progress for walkforward ${data.walkforwardId}: ${data.progress}%`,
      );
      this.broadcastToUser(data.userId, 'walkforward:progress', data);
    });

    // Listen for walkforward completion
    this.backtestPubSub.onWalkforwardComplete((data) => {
      this.logger.log(
        `Broadcasting completion for walkforward ${data.walkforwardId}`,
      );
      this.broadcastToUser(data.userId, 'walkforward:complete', data);
    });
  }

  /**
   * Broadcast message to all sockets connected for a specific user
   */
  private broadcastToUser(userId: string, event: string, data: any) {
    // Check if server is initialized
    if (!this.server) {
      this.logger.warn(
        `WebSocket server not initialized, cannot broadcast ${event} to user ${userId}`,
      );
      return;
    }

    const sockets = this.userSockets.get(userId);

    if (!sockets || sockets.size === 0) {
      this.logger.warn(
        `⚠️  No connected clients for user ${userId} - backtest will continue in background. Active users: ${JSON.stringify(Array.from(this.userSockets.keys()))}`,
      );
      return;
    }

    // Just emit to all socket IDs - Socket.IO will handle non-existent sockets gracefully
    const socketIds = Array.from(sockets);
    this.logger.log(
      `📤 Broadcasting ${event} to ${socketIds.length} socket(s) for user ${userId}: [${socketIds.join(', ')}]`,
    );

    socketIds.forEach((socketId) => {
      try {
        // Socket.IO's to() method handles non-existent sockets gracefully
        this.server.to(socketId).emit(event, data);
      } catch (error) {
        this.logger.error(
          `❌ Error emitting to socket ${socketId}: ${error.message}`,
        );
      }
    });

    this.logger.log(`✅ Broadcasted ${event} to user ${userId}`);
  }

  /**
   * Public method to emit backtest started event (called from algo service)
   */
  emitBacktestStarted(userId: string, backtestId: string, data: any) {
    this.broadcastToUser(userId, 'backtest:started', {
      backtestId,
      ...data,
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Public method to emit alert triggered event
   */
  emitAlertTriggered(userId: string, data: any) {
    this.broadcastToUser(userId, 'alert:triggered', {
      ...data,
      timestamp: new Date().toISOString(),
    });
  }

  // Legacy handlers (keeping for backward compatibility)
  @SubscribeMessage('backtest')
  handleBactestEvent(
    @MessageBody() data: string,
    @ConnectedSocket() client: Socket,
  ): string {
    console.log(data);
    return '';
  }

  @SubscribeMessage('signal')
  handleSignalEvent(@MessageBody() data: string): string {
    console.log(data);
    return '';
  }
}
