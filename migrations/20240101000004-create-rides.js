'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS rides (
        id UUID PRIMARY KEY,
        tenant_id UUID NOT NULL,
        region_id TEXT NOT NULL,
        rider_id UUID NOT NULL REFERENCES users(id),
        pickup_lat DOUBLE PRECISION NOT NULL,
        pickup_lng DOUBLE PRECISION NOT NULL,
        pickup_address TEXT,
        dest_lat DOUBLE PRECISION NOT NULL,
        dest_lng DOUBLE PRECISION NOT NULL,
        dest_address TEXT,
        tier TEXT NOT NULL CHECK (tier IN ('economy','premium','xl')),
        payment_method TEXT NOT NULL CHECK (payment_method IN ('card','wallet','cash')),
        state TEXT NOT NULL CHECK (state IN ('requested','assigning','assigned','started','ended','cancelled','failed')),
        driver_id UUID REFERENCES users(id),
        surge_multiplier NUMERIC(4,2) NOT NULL DEFAULT 1.0,
        fare_estimate NUMERIC(10,2),
        fare_final NUMERIC(10,2),
        idempotency_key TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS rides_tenant_idem_uniq ON rides (tenant_id, idempotency_key);
      CREATE INDEX IF NOT EXISTS rides_open_idx ON rides (state) WHERE state IN ('requested','assigning');
      CREATE INDEX IF NOT EXISTS rides_driver_active_idx ON rides (driver_id, state) WHERE state IN ('assigned','started');
      CREATE INDEX IF NOT EXISTS rides_rider_recent_idx ON rides (rider_id, created_at DESC);
    `);
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      DROP INDEX IF EXISTS rides_rider_recent_idx;
      DROP INDEX IF EXISTS rides_driver_active_idx;
      DROP INDEX IF EXISTS rides_open_idx;
      DROP INDEX IF EXISTS rides_tenant_idem_uniq;
      DROP TABLE IF EXISTS rides;
    `);
  },
};
