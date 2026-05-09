import { Op } from 'sequelize';
import { v4 as uuidv4 } from 'uuid';
import { sequelize } from '../../config/db';
import { Outbox } from '../../models/Outbox';
import { Payment } from '../../models/Payment';
import { logger } from '../../config/logger';
import { mockCharge } from './mock-psp';
import { emit } from '../notifications/emit';

const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 50;

export async function processOutbox(): Promise<void> {
  const rows = await Outbox.findAll({
    where: {
      dispatchedAt: null,
      nextAttemptAt: { [Op.lte]: new Date() },
    },
    order: [['id', 'ASC']],
    limit: BATCH_SIZE,
    lock: true,
    skipLocked: true,
  });

  for (const row of rows) {
    try {
      await handleRow(row);
    } catch (err: any) {
      logger.error({ err, outboxId: row.id }, 'Outbox row processing error');
    }
  }
}

async function handleRow(row: Outbox): Promise<void> {
  if (row.topic === 'payment.charge') {
    await handlePaymentCharge(row);
  } else if (row.topic === 'notification.send') {
    await handleNotificationSend(row);
  }
}

async function handlePaymentCharge(row: Outbox): Promise<void> {
  const { tripId, amount, currency, riderId } = row.payload as any;
  const idemKey = `pay:${tripId}`;

  // Ensure payment row exists
  let payment = await Payment.findOne({ where: { tripId } });
  if (!payment) {
    payment = await Payment.create({
      id: uuidv4(),
      tripId,
      amount,
      currency: currency ?? 'INR',
      status: 'pending',
      idempotencyKey: idemKey,
    });
  }

  const result = await mockCharge({
    idempotencyKey: idemKey,
    amount,
    currency: currency ?? 'INR',
    customerId: riderId,
  });

  if (result.status === 'succeeded') {
    await sequelize.transaction(async (t) => {
      await Payment.update(
        { status: 'succeeded', pspReference: result.ref, attempts: payment!.attempts + 1, updatedAt: new Date() },
        { where: { id: payment!.id }, transaction: t }
      );
      await Outbox.update({ dispatchedAt: new Date() }, { where: { id: row.id }, transaction: t });
    });

    emit(`ride:${(row.payload as any).rideId}`, 'payment.succeeded', { tripId, amount });
    logger.info({ tripId, ref: result.ref }, 'Payment succeeded');
  } else {
    const newAttempts = row.attempts + 1;
    const backoffMs = Math.min(Math.pow(2, newAttempts) * 1000, 300000);
    const nextAttempt = new Date(Date.now() + backoffMs);

    if (newAttempts >= MAX_ATTEMPTS) {
      await Payment.update(
        { status: 'failed', attempts: newAttempts, lastError: result.error },
        { where: { id: payment.id } }
      );
      await Outbox.update(
        { attempts: newAttempts, lastError: result.error, dispatchedAt: new Date() },
        { where: { id: row.id } }
      );
      emit('admin', 'payment.failed', { tripId, error: result.error });
      logger.error({ tripId, attempts: newAttempts }, 'Payment permanently failed after max attempts');
    } else {
      await Payment.update({ attempts: newAttempts, lastError: result.error }, { where: { id: payment.id } });
      await Outbox.update(
        { attempts: newAttempts, lastError: result.error, nextAttemptAt: nextAttempt },
        { where: { id: row.id } }
      );
      logger.warn({ tripId, attempts: newAttempts, nextAttempt }, 'Payment attempt failed, will retry');
    }
  }
}

async function handleNotificationSend(row: Outbox): Promise<void> {
  const { room, event, data } = row.payload as any;
  emit(room, event, data);
  await Outbox.update({ dispatchedAt: new Date() }, { where: { id: row.id } });
}
