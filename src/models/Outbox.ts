import { DataTypes, Model, Optional } from 'sequelize';
import { sequelize } from '../config/db';

export interface OutboxAttributes {
  id: number;
  topic: string;
  payload: Record<string, unknown>;
  dispatchedAt: Date | null;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  createdAt: Date;
}

export interface OutboxCreationAttributes extends Optional<OutboxAttributes, 'id' | 'dispatchedAt' | 'attempts' | 'nextAttemptAt' | 'lastError' | 'createdAt'> {}

export class Outbox extends Model<OutboxAttributes, OutboxCreationAttributes> implements OutboxAttributes {
  declare id: number;
  declare topic: string;
  declare payload: Record<string, unknown>;
  declare dispatchedAt: Date | null;
  declare attempts: number;
  declare nextAttemptAt: Date;
  declare lastError: string | null;
  declare createdAt: Date;
}

Outbox.init(
  {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    topic: { type: DataTypes.TEXT, allowNull: false },
    payload: { type: DataTypes.JSONB, allowNull: false },
    dispatchedAt: { type: DataTypes.DATE, field: 'dispatched_at' },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    nextAttemptAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'next_attempt_at' },
    lastError: { type: DataTypes.TEXT, field: 'last_error' },
    createdAt: { type: DataTypes.DATE, field: 'created_at' },
  },
  {
    sequelize,
    tableName: 'outbox',
    timestamps: false,
    underscored: true,
  }
);
