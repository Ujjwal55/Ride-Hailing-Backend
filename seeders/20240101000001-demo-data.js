'use strict';

const bcrypt = require('bcrypt');
const { v4: uuidv4 } = require('uuid');

const TENANT_ID = '00000000-0000-0000-0000-000000000001';
const REGION_ID = 'ap-south-1';
const PASSWORD_HASH = bcrypt.hashSync('pass1234', 10);

// Bangalore city center coords
const CENTER = { lat: 12.9716, lng: 77.5946 };

function randOffset() {
  return (Math.random() - 0.5) * 0.05; // ~2.5km spread
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const riderId = uuidv4();
    const adminId = uuidv4();

    // Rider
    await queryInterface.bulkInsert('users', [{
      id: riderId,
      tenant_id: TENANT_ID,
      email: 'rider@demo.com',
      password_hash: PASSWORD_HASH,
      role: 'rider',
      name: 'Demo Rider',
      phone: '+919999999999',
      deleted_at: null,
      created_at: new Date(),
      updated_at: new Date(),
    }]);

    // Admin
    await queryInterface.bulkInsert('users', [{
      id: adminId,
      tenant_id: TENANT_ID,
      email: 'admin@demo.com',
      password_hash: PASSWORD_HASH,
      role: 'admin',
      name: 'Demo Admin',
      phone: '+919999999998',
      deleted_at: null,
      created_at: new Date(),
      updated_at: new Date(),
    }]);

    // 20 drivers
    const driverUsers = [];
    const driverProfiles = [];
    // All demo drivers are economy so any default ride request reaches them
    const tiers = ['economy', 'economy', 'economy'];

    for (let i = 1; i <= 20; i++) {
      const driverId = uuidv4();
      driverUsers.push({
        id: driverId,
        tenant_id: TENANT_ID,
        email: `driver${i}@demo.com`,
        password_hash: PASSWORD_HASH,
        role: 'driver',
        name: `Driver ${i}`,
        phone: `+9188888${String(i).padStart(5, '0')}`,
        deleted_at: null,
        created_at: new Date(),
        updated_at: new Date(),
      });

      const lat = CENTER.lat + randOffset();
      const lng = CENTER.lng + randOffset();
      driverProfiles.push({
        id: driverId,
        tenant_id: TENANT_ID,
        region_id: REGION_ID,
        status: 'offline',
        vehicle_tier: tiers[i % 3],
        vehicle_plate: `KA0${i}AB${1000 + i}`,
        last_lat: lat,
        last_lng: lng,
        last_seen: new Date(),
        rating_avg: (4.5 + Math.random() * 0.5).toFixed(2),
        version: 0,
        created_at: new Date(),
        updated_at: new Date(),
      });
    }

    await queryInterface.bulkInsert('users', driverUsers);
    await queryInterface.bulkInsert('drivers', driverProfiles);

    console.log('Seeded: 1 rider (rider@demo.com), 1 admin (admin@demo.com), 20 drivers (driver1@demo.com ... driver20@demo.com), all with password: pass1234');
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.bulkDelete('drivers', null, {});
    await queryInterface.bulkDelete('users', { tenant_id: TENANT_ID }, {});
  },
};
