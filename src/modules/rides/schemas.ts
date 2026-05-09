import { z } from 'zod';

export const createRideSchema = z.object({
  pickupLat: z.number().min(-90).max(90),
  pickupLng: z.number().min(-180).max(180),
  pickupAddress: z.string().optional(),
  destLat: z.number().min(-90).max(90),
  destLng: z.number().min(-180).max(180),
  destAddress: z.string().optional(),
  tier: z.enum(['economy', 'premium', 'xl']).default('economy'),
  paymentMethod: z.enum(['card', 'wallet', 'cash']).default('card'),
});

export const estimateSchema = z.object({
  pickupLat: z.number().min(-90).max(90),
  pickupLng: z.number().min(-180).max(180),
  destLat: z.number().min(-90).max(90),
  destLng: z.number().min(-180).max(180),
  tier: z.enum(['economy', 'premium', 'xl']).default('economy'),
});
