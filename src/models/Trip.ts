import { DataTypes, Model, Optional } from 'sequelize';
import { sequelize } from '../config/db';
import { addUuidHook } from '../lib/uuid';

export type TripState = 'started' | 'ended';

export interface TripAttributes {
  id: string;
  rideId: string;
  startedAt: Date | null;
  endedAt: Date | null;
  distanceKm: number | null;
  durationMin: number | null;
  fare: number | null;
  state: TripState;
  version: number;
}

export interface TripCreationAttributes extends Optional<TripAttributes, 'startedAt' | 'endedAt' | 'distanceKm' | 'durationMin' | 'fare' | 'version'> {}

export class Trip extends Model<TripAttributes, TripCreationAttributes> implements TripAttributes {
  declare id: string;
  declare rideId: string;
  declare startedAt: Date | null;
  declare endedAt: Date | null;
  declare distanceKm: number | null;
  declare durationMin: number | null;
  declare fare: number | null;
  declare state: TripState;
  declare version: number;
}

Trip.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    rideId: { type: DataTypes.UUID, allowNull: false, unique: true, field: 'ride_id' },
    startedAt: { type: DataTypes.DATE, field: 'started_at' },
    endedAt: { type: DataTypes.DATE, field: 'ended_at' },
    distanceKm: { type: DataTypes.DECIMAL(8, 2), field: 'distance_km' },
    durationMin: { type: DataTypes.INTEGER, field: 'duration_min' },
    fare: { type: DataTypes.DECIMAL(10, 2) },
    state: { type: DataTypes.TEXT, allowNull: false },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  {
    sequelize,
    tableName: 'trips',
    timestamps: false,
    underscored: true,
  }
);
addUuidHook(Trip);
