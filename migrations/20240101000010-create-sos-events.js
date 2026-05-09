'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS sos_events (
        id UUID PRIMARY KEY,
        trip_id UUID NOT NULL REFERENCES trips(id),
        ride_id UUID NOT NULL REFERENCES rides(id),
        rider_id UUID NOT NULL REFERENCES users(id),
        driver_id UUID REFERENCES users(id),
        triggered_lat DOUBLE PRECISION,
        triggered_lng DOUBLE PRECISION,
        tracking_token TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved')),
        triggered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        resolved_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS sos_events_trip_idx ON sos_events (trip_id);
      CREATE INDEX IF NOT EXISTS sos_events_status_idx ON sos_events (status) WHERE status = 'active';
    `);
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      DROP INDEX IF EXISTS sos_events_status_idx;
      DROP INDEX IF EXISTS sos_events_trip_idx;
      DROP TABLE IF EXISTS sos_events;
    `);
  },
};
