import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { sequelize } from '../../config/db';

let pgContainer: StartedPostgreSqlContainer;
let redisContainer: StartedRedisContainer;

export async function setupContainers() {
  pgContainer = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('test_ride')
    .withUsername('test')
    .withPassword('test')
    .start();

  redisContainer = await new RedisContainer('redis:7-alpine').start();

  process.env.DATABASE_URL = pgContainer.getConnectionUri();
  process.env.REDIS_URL = redisContainer.getConnectionUrl();

  // Run migrations
  const { execSync } = await import('child_process');
  execSync(`DATABASE_URL=${process.env.DATABASE_URL} npx sequelize-cli db:migrate`, {
    env: { ...process.env },
    stdio: 'pipe',
  });

  await sequelize.authenticate();
}

export async function teardownContainers() {
  await sequelize.close();
  await pgContainer?.stop();
  await redisContainer?.stop();
}
