import assert from 'node:assert/strict';
import test from 'node:test';
import { closeDatabase, openDatabase } from '../src/db/connection.js';
import { DomainError } from '../src/domain/errors.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { createSQLiteRepository } from '../src/repositories/sqlite.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';
import { addUser } from './helpers/auth.js';

test('50 simultaneous attempts to book one seat allow exactly one booking', async (t) => {
  const database = openDatabase(':memory:');
  t.after(() => closeDatabase(database));

  const repository = createSQLiteRepository(database);
  await addUser(repository, 'oversell-organizer', 'organizer');
  for (let index = 1; index <= 50; index += 1) {
    await addUser(repository, `attendee-${index}`, 'attendee');
  }
  const eventService = createEventService(repository);
  const bookingService = createBookingService(repository, createMockPaymentGateway());

  const event = await eventService.create({
    title: 'Oversell test',
    city: 'Lagos',
    venue: 'Test Hall',
    startsAt: '2027-12-05T17:00:00Z',
  }, 'oversell-organizer');
  const tier = await eventService.addTier(event.id, {
    name: 'Final seat',
    priceCents: 1000,
    capacity: 1,
  }, 'oversell-organizer');
  await eventService.publish(event.id, 'oversell-organizer');
  const staleEvent = await repository.getEvent(event.id);
  const staleTier = await repository.getTier(event.id, tier.id);

  const results = await Promise.allSettled(
    Array.from({ length: 50 }, (_, index) =>
      bookingService.create(
        { tierId: tier.id, quantity: 1 },
        `attendee-${index + 1}`,
      ),
    ),
  );
  const succeeded = results.filter((result) => result.status === 'fulfilled');
  const rejected = results.filter((result) => result.status === 'rejected');

  assert.equal(succeeded.length, 1);
  assert.equal(rejected.length, 49);
  assert.ok(rejected.every((result) =>
    result.reason instanceof DomainError && result.reason.code === 'SOLD_OUT'
  ));
  assert.ok(rejected.every((result) => result.reason.message === 'The "Final seat" tier is sold out.'));
  assert.equal((await repository.listBookings()).length, 1);

  await repository.saveEvent(staleEvent);
  await repository.saveTier(event.id, staleTier);
  const storedEvent = await repository.getEvent(event.id);
  assert.equal(storedEvent.tiers.get(tier.id).sold, 1);
});
