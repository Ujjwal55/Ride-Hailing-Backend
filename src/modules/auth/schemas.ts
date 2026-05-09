import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(100),
  role: z.enum(['rider', 'driver']),
  name: z.string().min(1).max(100).optional(),
  phone: z.string().regex(/^\+?[0-9]{7,15}$/).optional(),
  vehicleTier: z.enum(['economy', 'premium', 'xl']).optional(),
  vehiclePlate: z.string().optional(),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(1),
});
