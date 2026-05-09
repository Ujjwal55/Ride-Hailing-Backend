import { DataTypes, Model, Optional } from 'sequelize';
import { sequelize } from '../config/db';

export type DriverStatus = 'offline' | 'available' | 'on_trip';
export type VehicleTier = 'economy' | 'premium' | 'xl';

export interface DriverAttributes {
  id: string;
  tenantId: string;
  regionId: string;
  status: DriverStatus;
  vehicleTier: VehicleTier;
  vehiclePlate: string | null;
  lastLat: number | null;
  lastLng: number | null;
  lastSeen: Date | null;
  ratingAvg: number;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface DriverCreationAttributes extends Optional<DriverAttributes, 'vehiclePlate' | 'lastLat' | 'lastLng' | 'lastSeen' | 'ratingAvg' | 'version' | 'createdAt' | 'updatedAt'> {}

export class Driver extends Model<DriverAttributes, DriverCreationAttributes> implements DriverAttributes {
  declare id: string;
  declare tenantId: string;
  declare regionId: string;
  declare status: DriverStatus;
  declare vehicleTier: VehicleTier;
  declare vehiclePlate: string | null;
  declare lastLat: number | null;
  declare lastLng: number | null;
  declare lastSeen: Date | null;
  declare ratingAvg: number;
  declare version: number;
  declare createdAt: Date;
  declare updatedAt: Date;
}

Driver.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    tenantId: { type: DataTypes.UUID, allowNull: false, field: 'tenant_id' },
    regionId: { type: DataTypes.TEXT, allowNull: false, field: 'region_id' },
    status: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'offline' },
    vehicleTier: { type: DataTypes.TEXT, allowNull: false, field: 'vehicle_tier' },
    vehiclePlate: { type: DataTypes.TEXT, field: 'vehicle_plate' },
    lastLat: { type: DataTypes.DOUBLE, field: 'last_lat' },
    lastLng: { type: DataTypes.DOUBLE, field: 'last_lng' },
    lastSeen: { type: DataTypes.DATE, field: 'last_seen' },
    ratingAvg: { type: DataTypes.DECIMAL(3, 2), defaultValue: 5.0, field: 'rating_avg' },
    version: { type: DataTypes.INTEGER, defaultValue: 0 },
    createdAt: { type: DataTypes.DATE, field: 'created_at' },
    updatedAt: { type: DataTypes.DATE, field: 'updated_at' },
  },
  {
    sequelize,
    tableName: 'drivers',
    timestamps: true,
    underscored: true,
  }
);
