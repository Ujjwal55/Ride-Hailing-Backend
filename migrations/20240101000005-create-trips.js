'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS trips (
        id UUID PRIMARY KEY,
        ride_id UUID NOT NULL UNIQUE REFERENCES rides(id),
        started_at TIMESTAMPTZ,
        ended_at TIMESTAMPTZ,
        distance_km NUMERIC(8,2),
        duration_min INTEGER,
        fare NUMERIC(10,2),
        state TEXT NOT NULL CHECK (state IN ('started','ended')),
        version INTEGER NOT NULL DEFAULT 0
      );
    `);
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`DROP TABLE IF EXISTS trips;`);
  },
};
