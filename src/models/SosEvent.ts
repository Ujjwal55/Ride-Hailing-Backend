import { DataTypes, Model, Optional } from 'sequelize';
import { sequelize } from '../config/db';
import { addUuidHook } from '../lib/uuid';

export type SosStatus = 'active' | 'resolved';

export interface SosEventAttributes {
  id: string;
  tripId: string;
  rideId: string;
  riderId: string;
  driverId: string | null;
  triggeredLat: number | null;
  triggeredLng: number | null;
  trackingToken: string;
  status: SosStatus;
  triggeredAt: Date;
  resolvedAt: Date | null;
}

export interface SosEventCreationAttributes extends Optional<SosEventAttributes, 'id' | 'driverId' | 'triggeredLat' | 'triggeredLng' | 'status' | 'triggeredAt' | 'resolvedAt'> {}

export class SosEvent extends Model<SosEventAttributes, SosEventCreationAttributes> implements SosEventAttributes {
  declare id: string;
  declare tripId: string;
  declare rideId: string;
  declare riderId: string;
  declare driverId: string | null;
  declare triggeredLat: number | null;
  declare triggeredLng: number | null;
  declare trackingToken: string;
  declare status: SosStatus;
  declare triggeredAt: Date;
  declare resolvedAt: Date | null;
}

SosEvent.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    tripId: { type: DataTypes.UUID, allowNull: false, field: 'trip_id' },
    rideId: { type: DataTypes.UUID, allowNull: false, field: 'ride_id' },
    riderId: { type: DataTypes.UUID, allowNull: false, field: 'rider_id' },
    driverId: { type: DataTypes.UUID, field: 'driver_id' },
    triggeredLat: { type: DataTypes.DOUBLE, field: 'triggered_lat' },
    triggeredLng: { type: DataTypes.DOUBLE, field: 'triggered_lng' },
    trackingToken: { type: DataTypes.TEXT, allowNull: false, unique: true, field: 'tracking_token' },
    status: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'active' },
    triggeredAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'triggered_at' },
    resolvedAt: { type: DataTypes.DATE, field: 'resolved_at' },
  },
  {
    sequelize,
    tableName: 'sos_events',
    timestamps: false,
    underscored: true,
  }
);

addUuidHook(SosEvent);
