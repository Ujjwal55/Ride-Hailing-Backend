import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import morgan from 'morgan';
import { env } from './config/env';
import { errorHandler } from './middleware/error';
import authRoutes from './modules/auth/routes';
import driverRoutes from './modules/drivers/routes';
import ridesRoutes from './modules/rides/routes';
import tripsRoutes from './modules/trips/routes';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
  app.use(compression());
  app.use(express.json({ limit: '1mb' }));
  app.use(morgan('combined'));

  // Health
  app.get('/health', (_req, res) => res.json({ status: 'ok', ts: Date.now() }));

  // Dev-only controls
  if (env.NODE_ENV !== 'production') {
    app.patch('/dev/psp-failure-rate', (req, res) => {
      const rate = parseFloat(req.body?.rate ?? '0');
      process.env.MOCK_PSP_FAILURE_RATE = String(rate);
      res.json({ rate });
    });
  }

  // API routes
  app.use('/v1/auth', authRoutes);
  app.use('/v1/drivers', driverRoutes);
  // rides router also handles /v1/drivers/:id/accept and /v1/drivers/:id/decline
  app.use('/v1/rides', ridesRoutes);
  app.use('/v1/trips', tripsRoutes);

  // Admin route
  app.get('/v1/admin/active', (req, res) => {
    // Driver.findAll + Ride.findAll for active states — served via socket.io admin snapshot, this is REST fallback
    res.json({ message: 'Use socket.io admin namespace for live data' });
  });

  app.use(errorHandler);

  return app;
}
