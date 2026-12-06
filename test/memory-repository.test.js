import assert from 'node:assert/strict';
import test from 'node:test';
import { addTier, createEvent, createStore } from '../src/domain/inventory.js';
import { createMemoryRepository } from '../src/repositories/memory.js';

test('memory repository returns copies and never overwrites stored seat counts', async () => {
  const repository = createMemoryRepository();
  const domainStore = createStore();
  const event = createEvent(domainStore, {
    title: 'Copy test',
    city: 'Lagos',
    venue: 'Hall',
    date: '2027-01-10',
  });
  const tier = addTier(domainStore, event.id, {
    name: 'General',
    priceCents: 500,
    capacity: 2,
  });
  await repository.saveEvent(event);
  await repository.saveTier(event.id, tier);
  assert.equal(await repository.reserveSeats(event.id, tier.id, 1), true);

  const eventCopy = await repository.getEvent(event.id);
  eventCopy.title = 'Changed outside the repository';
  eventCopy.tiers.get(tier.id).sold = 0;
  assert.equal((await repository.getEvent(event.id)).title, 'Copy test');
  eventCopy.title = 'Copy test';
  await repository.saveEvent(eventCopy);
  const tierCopy = await repository.getTier(event.id, tier.id);
  tierCopy.sold = 0;
  await repository.saveTier(event.id, tierCopy);
  assert.equal((await repository.getTier(event.id, tier.id)).sold, 1);
  assert.equal((await repository.getTier(event.id, tier.id)).remaining, 1);
  assert.equal(await repository.releaseSeats(event.id, tier.id, 1), true);
  assert.equal((await repository.getTier(event.id, tier.id)).sold, 0);

  const booking = {
    id: 'booking-id',
    reference: 'ABCD-2345',
    userId: 'attendee',
    eventId: event.id,
    tierId: tier.id,
    quantity: 1,
    totalCents: 500,
    status: 'pending',
    createdAt: '2027-01-01T00:00:00.000Z',
  };
  await repository.saveBooking(booking);
  booking.status = 'paid';
  const bookingCopy = await repository.getBooking(booking.reference);
  assert.equal(bookingCopy.status, 'pending');
  bookingCopy.status = 'cancelled';
  assert.equal((await repository.getBooking(booking.reference)).status, 'pending');
  assert.equal(await repository.transitionBooking(
    booking.reference,
    'pending',
    { status: 'cancelled' },
  ), true);
  assert.equal(await repository.transitionBooking(
    booking.reference,
    'pending',
    { status: 'paid' },
  ), false);
});

test('memory repository updates event details without replacing ownership or ticket inventory', async () => {
  const repository = createMemoryRepository();
  const store = createStore();
  const event = createEvent(store, {
    title: 'Original event',
    city: 'Lagos',
    venue: 'Original venue',
    date: '2027-01-10',
  });
  event.organizerId = 'organizer-1';
  await repository.saveEvent(event);
  const tier = addTier(store, event.id, {
    name: 'General',
    priceCents: 500,
    capacity: 2,
  });
  await repository.saveTier(event.id, tier);
  await repository.reserveSeats(event.id, tier.id, 1);

  const edited = await repository.getEvent(event.id);
  edited.title = 'Updated event';
  edited.name = 'Updated event';
  edited.description = 'Updated details.';
  edited.date = '2027-02-10';
  assert.equal(await repository.updateEvent(edited), true);

  const saved = await repository.getEvent(event.id);
  assert.equal(saved.title, 'Updated event');
  assert.equal(saved.organizerId, 'organizer-1');
  assert.equal(saved.tiers.get(tier.id).sold, 1);
  assert.equal(saved.tiers.get(tier.id).remaining, 1);
  assert.equal(await repository.updateEvent({ ...edited, id: 'missing' }), false);
});

test('memory repository manages event staff assignments and lists assigned events', async () => {
  const repository = createMemoryRepository();
  await repository.insertUser({
    id: 'staff-1',
    name: 'Door Staff',
    email: 'staff@example.test',
    role: 'staff',
  });
  const store = createStore();
  const event = createEvent(store, {
    title: 'Staff event',
    city: 'Lagos',
    venue: 'Hall',
    date: '2027-01-10',
  });
  await repository.saveEvent(event);

  assert.equal(await repository.isStaffAssignedToEvent(event.id, 'staff-1'), false);
  assert.equal(await repository.assignStaffToEvent(event.id, 'staff-1'), true);
  assert.equal(await repository.assignStaffToEvent(event.id, 'staff-1'), false);
  assert.equal(await repository.isStaffAssignedToEvent(event.id, 'staff-1'), true);
  assert.deepEqual(await repository.listStaffForEvent(event.id), [{
    id: 'staff-1',
    name: 'Door Staff',
    email: 'staff@example.test',
  }]);
  assert.deepEqual((await repository.listEventsForStaff('staff-1')).map(({ id }) => id), [event.id]);
  assert.equal(await repository.unassignStaffFromEvent(event.id, 'staff-1'), true);
  assert.equal(await repository.unassignStaffFromEvent(event.id, 'staff-1'), false);
  assert.deepEqual(await repository.listEventsForStaff('staff-1'), []);
});

test('memory repository enforces active waitlist uniqueness and preserves queue order', async () => {
  const repository = createMemoryRepository();
  const later = {
    id: 'later',
    eventId: 'event',
    tierId: 'tier',
    userId: 'user-later',
    quantity: 1,
    status: 'waiting',
    createdAt: '2027-01-01T00:00:01.000Z',
    offeredAt: null,
    offerExpiresAt: null,
  };
  const first = {
    ...later,
    id: 'first',
    userId: 'user-first',
    createdAt: '2027-01-01T00:00:00.000Z',
  };
  await repository.insertWaitlistEntry(later);
  await repository.insertWaitlistEntry(first);
  assert.deepEqual(
    (await repository.listWaitingForTier('tier')).map((entry) => entry.id),
    ['first', 'later'],
  );
  await assert.rejects(
    repository.insertWaitlistEntry({ ...first, id: 'duplicate' }),
    /UNIQUE constraint failed/,
  );

  assert.equal(await repository.transitionWaitlistEntry('first', 'waiting', {
    status: 'offered',
    offeredAt: '2027-01-01T00:00:02.000Z',
    offerExpiresAt: '2027-01-01T00:15:02.000Z',
  }), true);
  const active = await repository.findActiveWaitlistEntry('tier', 'user-first');
  assert.equal(active.status, 'offered');
  assert.equal((await repository.listOffersExpiredBefore('2027-01-01T00:15:02.000Z')).length, 1);
  assert.equal(await repository.transitionWaitlistEntry('first', 'waiting', {
    status: 'accepted',
  }), false);
});
