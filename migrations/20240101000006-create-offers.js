'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS offers (
        id UUID PRIMARY KEY,
        ride_id UUID NOT NULL REFERENCES rides(id),
        driver_id UUID NOT NULL REFERENCES users(id),
        expires_at TIMESTAMPTZ NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','expired')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS offers_one_accept_per_ride ON offers (ride_id) WHERE status = 'accepted';
      CREATE INDEX IF NOT EXISTS offers_driver_pending_idx ON offers (driver_id) WHERE status = 'pending';
      CREATE INDEX IF NOT EXISTS offers_expiry_idx ON offers (expires_at) WHERE status = 'pending';
    `);
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      DROP INDEX IF EXISTS offers_expiry_idx;
      DROP INDEX IF EXISTS offers_driver_pending_idx;
      DROP INDEX IF EXISTS offers_one_accept_per_ride;
      DROP TABLE IF EXISTS offers;
    `);
  },
};
