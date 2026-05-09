import { DataTypes, Model, Optional } from 'sequelize';
import { sequelize } from '../config/db';
import { addUuidHook } from '../lib/uuid';

export type PaymentStatus = 'pending' | 'succeeded' | 'failed';

export interface PaymentAttributes {
  id: string;
  tripId: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  pspReference: string | null;
  idempotencyKey: string;
  attempts: number;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentCreationAttributes extends Optional<PaymentAttributes, 'id' | 'currency' | 'pspReference' | 'attempts' | 'lastError' | 'createdAt' | 'updatedAt'> {}

export class Payment extends Model<PaymentAttributes, PaymentCreationAttributes> implements PaymentAttributes {
  declare id: string;
  declare tripId: string;
  declare amount: number;
  declare currency: string;
  declare status: PaymentStatus;
  declare pspReference: string | null;
  declare idempotencyKey: string;
  declare attempts: number;
  declare lastError: string | null;
  declare createdAt: Date;
  declare updatedAt: Date;
}

Payment.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    tripId: { type: DataTypes.UUID, allowNull: false, unique: true, field: 'trip_id' },
    amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    currency: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'INR' },
    status: { type: DataTypes.TEXT, allowNull: false },
    pspReference: { type: DataTypes.TEXT, field: 'psp_reference' },
    idempotencyKey: { type: DataTypes.TEXT, allowNull: false, unique: true, field: 'idempotency_key' },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    lastError: { type: DataTypes.TEXT, field: 'last_error' },
    createdAt: { type: DataTypes.DATE, field: 'created_at' },
    updatedAt: { type: DataTypes.DATE, field: 'updated_at' },
  },
  {
    sequelize,
    tableName: 'payments',
    timestamps: true,
    underscored: true,
  }
);
addUuidHook(Payment);
