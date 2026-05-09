import { v4 as uuidv4 } from 'uuid';
import { env } from '../../config/env';

export interface PSPChargeRequest {
  idempotencyKey: string;
  amount: number;
  currency: string;
  customerId: string;
}

export interface PSPChargeResponse {
  ref: string;
  status: 'succeeded' | 'failed';
  error?: string;
}

// In-process mock PSP — simulates network latency and configurable failure rate
export async function mockCharge(req: PSPChargeRequest): Promise<PSPChargeResponse> {
  // Simulate network latency 50–300ms
  await new Promise((r) => setTimeout(r, 50 + Math.random() * 250));

  const failRate = env.MOCK_PSP_FAILURE_RATE;
  if (Math.random() < failRate) {
    return { ref: '', status: 'failed', error: 'PSP_DECLINED' };
  }

  return { ref: `mock_${uuidv4()}`, status: 'succeeded' };
}
