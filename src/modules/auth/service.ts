import { uuidv7 } from 'uuidv7';
import { Op } from 'sequelize';
import { sequelize } from '../../config/db';
import { env } from '../../config/env';
import { User } from '../../models/User';
import { Driver } from '../../models/Driver';
import { RefreshToken } from '../../models/RefreshToken';
import { hashPassword, verifyPassword, generateRefreshToken, hashRefreshToken } from '../../lib/password';
import { signAccessToken } from '../../lib/jwt';
import { AppError } from '../../middleware/error';
import ms from 'ms';

function msFromTTL(ttl: string): number {
  // simple parser: 7d → ms, 15m → ms
  const units: Record<string, number> = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
  const match = ttl.match(/^(\d+)([smhd])$/);
  if (!match) return 7 * 86400000;
  return parseInt(match[1]) * (units[match[2]] ?? 86400000);
}

async function issueTokenPair(userId: string, tenantId: string, role: string) {
  const accessToken = signAccessToken({ sub: userId, tenantId, role });
  const rawRefresh = generateRefreshToken();
  const tokenHash = hashRefreshToken(rawRefresh);
  const expiresAt = new Date(Date.now() + msFromTTL(env.JWT_REFRESH_TTL));

  await RefreshToken.create({ id: uuidv7(), userId, tokenHash, expiresAt });
  return { accessToken, refreshToken: rawRefresh };
}

export async function register(data: {
  email: string;
  password: string;
  role: 'rider' | 'driver';
  name?: string;
  phone?: string;
  vehicleTier?: string;
  vehiclePlate?: string;
}) {
  const existing = await User.findOne({ where: { email: data.email } });
  if (existing) throw new AppError(409, 'Email already registered');

  const tenantId = env.DEFAULT_TENANT_ID;
  const regionId = env.DEFAULT_REGION_ID;

  const user = await sequelize.transaction(async (t) => {
    const u = await User.create(
      {
        id: uuidv7(), // uuid v7 is used for time-based unique id generation as auto increment ids are not safe and risk of collisions in distributed systems.
        tenantId,
        email: data.email,
        passwordHash: await hashPassword(data.password),
        role: data.role,
        name: data.name ?? null,
        phone: data.phone ?? null,
      },
      { transaction: t }
    );

    if (data.role === 'driver') {
      await Driver.create(
        {
          id: u.id,
          tenantId,
          regionId,
          status: 'offline',
          vehicleTier: (data.vehicleTier as any) ?? 'economy',
          vehiclePlate: data.vehiclePlate ?? null,
        },
        { transaction: t }
      );
    }
    return u;
  });

  const tokens = await issueTokenPair(user.id, user.tenantId, user.role);
  return { user: { id: user.id, email: user.email, role: user.role, name: user.name }, ...tokens };
}

export async function login(email: string, password: string) {
  const user = await User.findOne({ where: { email } });
  if (!user) throw new AppError(401, 'Invalid credentials');

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) throw new AppError(401, 'Invalid credentials');

  const tokens = await issueTokenPair(user.id, user.tenantId, user.role);
  return { user: { id: user.id, email: user.email, role: user.role, name: user.name }, ...tokens };
}

export async function refresh(rawToken: string) {
  const tokenHash = hashRefreshToken(rawToken);
  const stored = await RefreshToken.findOne({ where: { tokenHash } });

  if (!stored) throw new AppError(401, 'Invalid refresh token');

  if (stored.revokedAt) {
    // Reuse detected — revoke entire chain
    await revokeChain(stored.id);
    throw new AppError(401, 'Refresh token reuse detected. Please log in again.');
  }

  if (stored.expiresAt < new Date()) throw new AppError(401, 'Refresh token expired');

  const user = await User.findByPk(stored.userId);
  if (!user) throw new AppError(401, 'User not found');

  // Rotate: revoke old, issue new
  const newId = uuidv7();
  await RefreshToken.update(
    { revokedAt: new Date(), replacedBy: newId },
    { where: { id: stored.id } }
  );

  const rawRefresh = generateRefreshToken();
  const newHash = hashRefreshToken(rawRefresh);
  const expiresAt = new Date(Date.now() + msFromTTL(env.JWT_REFRESH_TTL));
  await RefreshToken.create({ id: newId, userId: user.id, tokenHash: newHash, expiresAt });

  const accessToken = signAccessToken({ sub: user.id, tenantId: user.tenantId, role: user.role });
  return { accessToken, refreshToken: rawRefresh };
}

export async function logout(rawToken: string) {
  const tokenHash = hashRefreshToken(rawToken);
  await RefreshToken.update({ revokedAt: new Date() }, { where: { tokenHash, revokedAt: null } });
}

async function revokeChain(startId: string) {
  let currentId: string | null = startId;
  const seen = new Set<string>();
  while (currentId && !seen.has(currentId)) {
    seen.add(currentId);
    const token: RefreshToken | null = await RefreshToken.findByPk(currentId);
    if (!token) break;
    if (!token.revokedAt) {
      await token.update({ revokedAt: new Date() });
    }
    currentId = token.replacedBy;
  }
}
