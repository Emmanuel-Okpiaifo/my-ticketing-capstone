import { randomBytes } from 'node:crypto';
import {
  addTier,
  createEvent,
  createStore,
  publishEvent,
} from '../src/domain/inventory.js';
import { DATABASE_PATH } from '../src/config.js';
import { closeDatabase, openDatabase } from '../src/db/connection.js';
import { createSQLiteRepository } from '../src/repositories/sqlite.js';
import { hashPassword } from '../src/lib/password.js';

const database = openDatabase(DATABASE_PATH);

try {
  const repository = createSQLiteRepository(database);
  const existingEvents = await repository.listEvents();
  if (existingEvents.length > 0) {
    const seededStaff = await repository.findUserByEmail('staff@example.test');
    if (seededStaff) {
      for (const event of existingEvents) {
        if (event.organizerId === 'seed-organizer') {
          await repository.assignStaffToEvent(event.id, seededStaff.id);
        }
      }
    }
    console.log('Database already has events; seed skipped.');
  } else {
    const seedPassword = process.env.SEED_PASSWORD ?? randomBytes(18).toString('base64url');
    if (!process.env.SEED_PASSWORD) {
      console.log(`Generated seed password (shown once): ${seedPassword}`);
    }

    const users = [
      { id: 'seed-organizer', name: 'Seed Organizer', email: 'organizer@example.test', role: 'organizer' },
      { id: 'seed-attendee', name: 'Seed Attendee', email: 'attendee@example.test', role: 'attendee' },
      { id: 'seed-staff', name: 'Seed Staff', email: 'staff@example.test', role: 'staff' },
    ];
    for (const user of users) {
      user.passwordHash = await hashPassword(seedPassword);
      await repository.insertUser(user);
    }

    const events = [
      {
        title: 'Lagos Tech Meetup',
        city: 'Lagos',
        venue: 'Landmark Centre',
        date: '2027-03-20T17:00:00Z',
        tierName: 'General',
        priceCents: 500000,
        capacity: 100,
      },
      {
        title: 'Abuja Jazz Night',
        city: 'Abuja',
        venue: 'City Arts Hall',
        date: '2027-05-14T19:00:00Z',
        tierName: 'Standard',
        priceCents: 350000,
        capacity: 80,
      },
      {
        title: 'Port Harcourt Book Fair',
        city: 'Port Harcourt',
        venue: 'Rivers Convention Centre',
        date: '2027-08-07T10:00:00Z',
        tierName: 'Entry',
        priceCents: 150000,
        capacity: 120,
      },
    ];
    for (const details of events) {
      const store = createStore();
      const event = createEvent(store, details);
      event.organizerId = 'seed-organizer';
      await repository.saveEvent(event);
      const tier = addTier(store, event.id, {
        name: details.tierName,
        priceCents: details.priceCents,
        capacity: details.capacity,
      });
      await repository.saveTier(event.id, tier);
      publishEvent(store, event.id);
      await repository.saveEvent(event);
      await repository.assignStaffToEvent(event.id, 'seed-staff');
      console.log(`Seeded event ${event.id} with tier ${tier.id}.`);
    }
  }
} finally {
  closeDatabase(database);
}
