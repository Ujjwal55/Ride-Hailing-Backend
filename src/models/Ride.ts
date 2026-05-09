import { DataTypes, Model, Optional } from 'sequelize';
import { sequelize } from '../config/db';
import { addUuidHook } from '../lib/uuid';

export type RideState = 'requested' | 'assigning' | 'assigned' | 'started' | 'ended' | 'cancelled' | 'failed';
export type PaymentMethod = 'card' | 'wallet' | 'cash';

export interface RideAttributes {
  id: string;
  tenantId: string;
  regionId: string;
  riderId: string;
  pickupLat: number;
  pickupLng: number;
  pickupAddress: string | null;
  destLat: number;
  destLng: number;
  destAddress: string | null;
  tier: 'economy' | 'premium' | 'xl';
  paymentMethod: PaymentMethod;
  state: RideState;
  driverId: string | null;
  surgeMultiplier: number;
  fareEstimate: number | null;
  fareFinal: number | null;
  idempotencyKey: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface RideCreationAttributes extends Optional<RideAttributes, 'pickupAddress' | 'destAddress' | 'driverId' | 'surgeMultiplier' | 'fareEstimate' | 'fareFinal' | 'version' | 'createdAt' | 'updatedAt'> {}

export class Ride extends Model<RideAttributes, RideCreationAttributes> implements RideAttributes {
  declare id: string;
  declare tenantId: string;
  declare regionId: string;
  declare riderId: string;
  declare pickupLat: number;
  declare pickupLng: number;
  declare pickupAddress: string | null;
  declare destLat: number;
  declare destLng: number;
  declare destAddress: string | null;
  declare tier: 'economy' | 'premium' | 'xl';
  declare paymentMethod: PaymentMethod;
  declare state: RideState;
  declare driverId: string | null;
  declare surgeMultiplier: number;
  declare fareEstimate: number | null;
  declare fareFinal: number | null;
  declare idempotencyKey: string;
  declare version: number;
  declare createdAt: Date;
  declare updatedAt: Date;
}

Ride.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    tenantId: { type: DataTypes.UUID, allowNull: false, field: 'tenant_id' },
    regionId: { type: DataTypes.TEXT, allowNull: false, field: 'region_id' },
    riderId: { type: DataTypes.UUID, allowNull: false, field: 'rider_id' },
    pickupLat: { type: DataTypes.DOUBLE, allowNull: false, field: 'pickup_lat' },
    pickupLng: { type: DataTypes.DOUBLE, allowNull: false, field: 'pickup_lng' },
    pickupAddress: { type: DataTypes.TEXT, field: 'pickup_address' },
    destLat: { type: DataTypes.DOUBLE, allowNull: false, field: 'dest_lat' },
    destLng: { type: DataTypes.DOUBLE, allowNull: false, field: 'dest_lng' },
    destAddress: { type: DataTypes.TEXT, field: 'dest_address' },
    tier: { type: DataTypes.TEXT, allowNull: false },
    paymentMethod: { type: DataTypes.TEXT, allowNull: false, field: 'payment_method' },
    state: { type: DataTypes.TEXT, allowNull: false },
    driverId: { type: DataTypes.UUID, field: 'driver_id' },
    surgeMultiplier: { type: DataTypes.DECIMAL(4, 2), allowNull: false, defaultValue: 1.0, field: 'surge_multiplier' },
    fareEstimate: { type: DataTypes.DECIMAL(10, 2), field: 'fare_estimate' },
    fareFinal: { type: DataTypes.DECIMAL(10, 2), field: 'fare_final' },
    idempotencyKey: { type: DataTypes.TEXT, allowNull: false, field: 'idempotency_key' },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    createdAt: { type: DataTypes.DATE, field: 'created_at' },
    updatedAt: { type: DataTypes.DATE, field: 'updated_at' },
  },
  {
    sequelize,
    tableName: 'rides',
    timestamps: true,
    underscored: true,
  }
);
addUuidHook(Ride);
