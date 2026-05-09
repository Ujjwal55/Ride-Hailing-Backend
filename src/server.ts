// newrelic MUST be the first import for proper instrumentation
import newrelic from 'newrelic';
import http from 'http';
import { createApp } from './app';
import { connectDB } from './config/db';
import redis from './config/redis';
import { env } from './config/env';
import { logger } from './config/logger';
import { initSocketIO } from './modules/notifications/socket';
import { startOfferTimeoutWorker, stopOfferTimeoutWorker } from './workers/offer-timeout';
import { startOutboxDispatcher, stopOutboxDispatcher } from './workers/outbox-dispatcher';
import { Driver } from './models/Driver';
import { Ride } from './models/Ride';

async function main() {
  // Wait for DB and Redis
  await connectDB();
  logger.info('Database connected');

  await redis.ping();
  logger.info('Redis connected');

  // Reset all drivers to offline on startup.
  // When the server restarts, all socket connections drop and Redis keys expire,
  // but Postgres retains whatever status was set in the previous session.
  // This prevents stale 'available' states from showing in the admin dashboard.
  const resetCount = await Driver.update(
    { status: 'offline' },
    { where: { status: ['available', 'on_trip'] } }
  );
  logger.info({ driversReset: resetCount[0] }, 'Reset stale driver statuses to offline');

  // Fail all rides stuck in 'requested' or 'assigning' from previous sessions.
  // These will never be matched since their matching flow died with the process.
  const staleRides = await Ride.update(
    { state: 'failed' },
    { where: { state: ['requested', 'assigning'] } }
  );
  logger.info({ ridesCleanedUp: staleRides[0] }, 'Cleaned up stale rides from previous session');

  const app = createApp();
  const httpServer = http.createServer(app);

  // Attach socket.io to the http server
  const io = initSocketIO(httpServer);
  app.set('io', io);

  // Start workers
  startOfferTimeoutWorker();
  startOutboxDispatcher();

  httpServer.listen(env.PORT, () => {
    logger.info(`Server listening on port ${env.PORT}`);
  });

  // Custom NR metrics
  setInterval(() => {
    newrelic.recordMetric('Custom/active_drivers', 0); // Updated by admin snapshot
  }, 10000);

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down gracefully');
    stopOfferTimeoutWorker();
    stopOutboxDispatcher();
    httpServer.close(() => {
      redis.disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error(err, 'Fatal startup error');
  process.exit(1);
});
