'use strict';

exports.config = {
  app_name: [process.env.NEW_RELIC_APP_NAME || 'ride-hailing-backend-dev'],
  license_key: process.env.NEW_RELIC_LICENSE_KEY || '',
  logging: {
    level: 'info',
    filepath: 'stdout',
  },
  distributed_tracing: {
    enabled: true,
  },
  transaction_tracer: {
    enabled: true,
    transaction_threshold: 100,
    record_sql: 'obfuscated',
    explain_threshold: 500,
  },
  slow_sql: {
    enabled: true,
    max_samples: 10,
  },
  allow_all_headers: true,
  attributes: {
    exclude: ['request.headers.cookie', 'request.headers.authorization'],
  },
};
