import { DataTypes, Model, Optional } from 'sequelize';
import { sequelize } from '../config/db';
import { addUuidHook } from '../lib/uuid';

export type UserRole = 'rider' | 'driver' | 'admin';

export interface UserAttributes {
  id: string;
  tenantId: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  name: string | null;
  phone: string | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserCreationAttributes extends Optional<UserAttributes, 'id' | 'name' | 'phone' | 'deletedAt' | 'createdAt' | 'updatedAt'> {}

export class User extends Model<UserAttributes, UserCreationAttributes> implements UserAttributes {
  declare id: string;
  declare tenantId: string;
  declare email: string;
  declare passwordHash: string;
  declare role: UserRole;
  declare name: string | null;
  declare phone: string | null;
  declare deletedAt: Date | null;
  declare createdAt: Date;
  declare updatedAt: Date;
}

User.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    tenantId: { type: DataTypes.UUID, allowNull: false, field: 'tenant_id' },
    email: { type: DataTypes.TEXT, allowNull: false },
    passwordHash: { type: DataTypes.TEXT, allowNull: false, field: 'password_hash' },
    role: { type: DataTypes.TEXT, allowNull: false },
    name: { type: DataTypes.TEXT },
    phone: { type: DataTypes.TEXT },
    deletedAt: { type: DataTypes.DATE, field: 'deleted_at' },
    createdAt: { type: DataTypes.DATE, field: 'created_at' },
    updatedAt: { type: DataTypes.DATE, field: 'updated_at' },
  },
  {
    sequelize,
    tableName: 'users',
    paranoid: true,
    timestamps: true,
    underscored: true,
  }
);
addUuidHook(User);
