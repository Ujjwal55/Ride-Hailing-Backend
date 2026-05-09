import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { verifyAccessToken } from '../../lib/jwt';
import { logger } from '../../config/logger';
import { Ride } from '../../models/Ride';
import redis from '../../config/redis';

let io: SocketIOServer | null = null;

export function initSocketIO(httpServer: HttpServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: { origin: process.env.CORS_ORIGIN ?? 'http://localhost:3000', credentials: true },
    transports: ['websocket', 'polling'],
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required'));
    try {
      const payload = verifyAccessToken(token);
      (socket as any).user = payload;
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', async (socket: Socket) => {
    const user = (socket as any).user;
    logger.debug({ userId: user.sub, role: user.role }, 'Socket connected');

    socket.join(`user:${user.sub}`);

    if (user.role === 'driver') {
      socket.join(`driver:${user.sub}`);

      // Re-deliver any buffered offer — handles the case where an offer was emitted
      // before this socket finished joining the driver room (initial connect race or reconnect)
      const pending = await redis.get(`pending_offer:${user.sub}`);
      if (pending) {
        try {
          socket.emit('offer.new', JSON.parse(pending));
          logger.debug({ userId: user.sub }, 'Re-delivered pending offer on connect');
        } catch {
          // Stale/corrupt buffer — ignore
        }
      }
    }

    if (user.role === 'admin') {
      socket.join('admin');
    }

    // Rider joins ride room when ride is active
    socket.on('join:ride', async ({ rideId }: { rideId: string }) => {
      const ride = await Ride.findByPk(rideId);
      if (!ride) return;
      if (ride.riderId === user.sub || ride.driverId === user.sub) {
        socket.join(`ride:${rideId}`);
        if (ride.driverId) socket.join(`driver_location:${ride.driverId}`);
        logger.debug({ userId: user.sub, rideId }, 'Joined ride room');
      }
    });

    socket.on('disconnect', () => {
      logger.debug({ userId: user.sub }, 'Socket disconnected');
    });
  });

  return io;
}

export function getIO(): SocketIOServer | null {
  return io;
}
