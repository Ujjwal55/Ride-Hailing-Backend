import { DataTypes, Model, Optional } from 'sequelize';
import { sequelize } from '../config/db';
import { addUuidHook } from '../lib/uuid';

export type OfferStatus = 'pending' | 'accepted' | 'declined' | 'expired';

export interface OfferAttributes {
  id: string;
  rideId: string;
  driverId: string;
  expiresAt: Date;
  status: OfferStatus;
  createdAt: Date;
}

export interface OfferCreationAttributes extends Optional<OfferAttributes, 'id' | 'createdAt'> {}

export class Offer extends Model<OfferAttributes, OfferCreationAttributes> implements OfferAttributes {
  declare id: string;
  declare rideId: string;
  declare driverId: string;
  declare expiresAt: Date;
  declare status: OfferStatus;
  declare createdAt: Date;
}

Offer.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    rideId: { type: DataTypes.UUID, allowNull: false, field: 'ride_id' },
    driverId: { type: DataTypes.UUID, allowNull: false, field: 'driver_id' },
    expiresAt: { type: DataTypes.DATE, allowNull: false, field: 'expires_at' },
    status: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'pending' },
    createdAt: { type: DataTypes.DATE, field: 'created_at' },
  },
  {
    sequelize,
    tableName: 'offers',
    timestamps: false,
    underscored: true,
  }
);
addUuidHook(Offer);
