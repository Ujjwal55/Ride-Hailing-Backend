import { DataTypes, Model, Optional } from 'sequelize';
import { sequelize } from '../config/db';
import { addUuidHook } from '../lib/uuid';

export type RecipientType = 'user' | 'admin' | 'system';
export type NotificationChannel = 'in_app' | 'push' | 'email' | 'sms';

export interface NotificationAttributes {
  id: string;
  tenantId: string;
  recipientType: RecipientType;
  recipientId: string;
  channel: NotificationChannel;
  type: string;
  payload: Record<string, unknown> | null;
  readAt: Date | null;
  deliveredAt: Date | null;
  createdAt: Date;
}

export interface NotificationCreationAttributes extends Optional<NotificationAttributes, 'id' | 'payload' | 'readAt' | 'deliveredAt' | 'createdAt'> {}

export class Notification extends Model<NotificationAttributes, NotificationCreationAttributes> implements NotificationAttributes {
  declare id: string;
  declare tenantId: string;
  declare recipientType: RecipientType;
  declare recipientId: string;
  declare channel: NotificationChannel;
  declare type: string;
  declare payload: Record<string, unknown> | null;
  declare readAt: Date | null;
  declare deliveredAt: Date | null;
  declare createdAt: Date;
}

Notification.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    tenantId: { type: DataTypes.UUID, allowNull: false, field: 'tenant_id' },
    recipientType: { type: DataTypes.TEXT, allowNull: false, field: 'recipient_type' },
    recipientId: { type: DataTypes.UUID, allowNull: false, field: 'recipient_id' },
    channel: { type: DataTypes.TEXT, allowNull: false },
    type: { type: DataTypes.TEXT, allowNull: false },
    payload: { type: DataTypes.JSONB },
    readAt: { type: DataTypes.DATE, field: 'read_at' },
    deliveredAt: { type: DataTypes.DATE, field: 'delivered_at' },
    createdAt: { type: DataTypes.DATE, field: 'created_at' },
  },
  {
    sequelize,
    tableName: 'notifications',
    timestamps: false,
    underscored: true,
  }
);
addUuidHook(Notification);
