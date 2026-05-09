'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY,
        tenant_id UUID NOT NULL,
        email TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('rider','driver','admin')),
        name TEXT,
        phone TEXT,
        deleted_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS users_email_uniq ON users (email) WHERE deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS users_tenant_role_idx ON users (tenant_id, role) WHERE deleted_at IS NULL;
    `);
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      DROP INDEX IF EXISTS users_tenant_role_idx;
      DROP INDEX IF EXISTS users_email_uniq;
      DROP TABLE IF EXISTS users;
    `);
  },
};
