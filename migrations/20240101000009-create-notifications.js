'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id UUID PRIMARY KEY,
        tenant_id UUID NOT NULL,
        recipient_type TEXT NOT NULL CHECK (recipient_type IN ('user','admin','system')),
        recipient_id UUID NOT NULL,
        channel TEXT NOT NULL CHECK (channel IN ('in_app','push','email','sms')),
        type TEXT NOT NULL,
        payload JSONB,
        read_at TIMESTAMPTZ,
        delivered_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON notifications (tenant_id, recipient_type, recipient_id, read_at);
    `);
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      DROP INDEX IF EXISTS notifications_recipient_idx;
      DROP TABLE IF EXISTS notifications;
    `);
  },
};
