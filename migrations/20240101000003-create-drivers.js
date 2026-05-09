'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS drivers (
        id UUID PRIMARY KEY REFERENCES users(id),
        tenant_id UUID NOT NULL,
        region_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('offline','available','on_trip')),
        vehicle_tier TEXT NOT NULL CHECK (vehicle_tier IN ('economy','premium','xl')),
        vehicle_plate TEXT,
        last_lat DOUBLE PRECISION,
        last_lng DOUBLE PRECISION,
        last_seen TIMESTAMPTZ,
        rating_avg NUMERIC(3,2) DEFAULT 5.0,
        version INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS drivers_tenant_region_status_idx ON drivers (tenant_id, region_id, status);
    `);
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      DROP INDEX IF EXISTS drivers_tenant_region_status_idx;
      DROP TABLE IF EXISTS drivers;
    `);
  },
};
