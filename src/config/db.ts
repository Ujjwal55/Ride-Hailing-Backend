import { Sequelize } from 'sequelize';
import { env } from './env';

export const sequelize = new Sequelize(env.DATABASE_URL, {
  dialect: 'postgres',
  logging: env.NODE_ENV === 'development' ? (sql) => logger.debug(sql) : false,
  pool: {
    max: 20,
    min: 2,
    acquire: 30000,
    idle: 10000,
  },
  define: {
    underscored: true,
    timestamps: true,
  },
});

// Lazy import to avoid circular deps
let logger: any = console;
import('./logger').then((m) => {
  logger = m.logger;
}).catch(() => {});

export async function connectDB(): Promise<void> {
  await sequelize.authenticate();
}
