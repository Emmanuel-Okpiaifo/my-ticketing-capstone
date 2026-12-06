import assert from 'node:assert/strict';
import test from 'node:test';
import { createFakeClock, DAY, MINUTE } from '../src/lib/clock.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { closeDatabase, openDatabase } from '../src/db/connection.js';
import { createSQLiteRepository } from '../src/repositories/sqlite.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';
import { startApp } from './helpers/http.js';

function recordingGateway({ refundSuccess = true } = {}) {
  const charges = [];
  const refunds = [];
  return {
    charges,
    refunds,
    async charge(payment) {
      charges.push(payment);
      return { success: true, transactionId: `transaction-${charges.length}` };
    },
    async refund(refund) {
      refunds.push(refund);
      return refundSuccess
        ? { success: true, refundId: `refund-${refunds.length}` }
        : { success: false };
    },
  };
}

async function createPaidBooking(app, clock, startsInDays = 10, totalCents = 10001) {
  const organizer = await app.signup('Refund Organizer', 'organizer');
  const attendee = await app.signup('Refund Attendee');
  const eventResponse = await app.call('POST', '/api/events', {
    token: organizer.body.token,
    body: {
      title: 'Refund test event',
      city: 'Lagos',
      venue: 'Test Hall',
      startsAt: new Date(clock().getTime() + startsInDays * DAY).toISOString(),
    },
  });
  assert.equal(eventResponse.statusCode, 201);
  const event = eventResponse.body;
  const tierResponse = await app.call('POST', `/api/events/${event.id}/tiers`, {
    token: organizer.body.token,
    body: { name: 'General', priceCents: totalCents, capacity: 1 },
  });
  assert.equal(tierResponse.statusCode, 201);
  const tier = tierResponse.body;
  const publish = await app.call('POST', `/api/events/${event.id}/publish`, {
    token: organizer.body.token,
  });
  assert.equal(publish.statusCode, 200);
  const created = await app.call('POST', '/api/bookings', {
    token: attendee.body.token,
    body: { tierId: tier.id, quantity: 1 },
  });
  assert.equal(created.statusCode, 201);
  const booking = created.body;
  const paid = await app.call('POST', `/api/bookings/${booking.reference}/pay`, {
    token: attendee.body.token,
    body: { paymentToken: 'tok_success' },
  });
  assert.equal(paid.statusCode, 200);
  return { organizer, attendee, event, tier, booking };
}

async function remainingSeats(app, eventId) {
  const response = await app.call('GET', `/api/events/${eventId}`);
  assert.equal(response.statusCode, 200);
  return response.body.tiers[0].remaining;
}

async function createServiceFixture(t, clock) {
  const database = openDatabase(':memory:');
  t.after(() => closeDatabase(database));
  const repository = createSQLiteRepository(database);
  const organizer = {
    id: 'service-organizer',
    name: 'Service Organizer',
    email: 'service-organizer@example.test',
    role: 'organizer',
  };
  const attendee = {
    id: 'service-attendee',
    name: 'Service Attendee',
    email: 'service-attendee@example.test',
    role: 'attendee',
  };
  await repository.insertUser(organizer);
  await repository.insertUser(attendee);

  const eventService = createEventService(repository);
  const event = await eventService.create({
    title: 'Booking service test',
    city: 'Lagos',
    venue: 'Test Hall',
    startsAt: new Date(clock().getTime() + 10 * DAY).toISOString(),
  }, organizer.id);
  const tier = await eventService.addTier(event.id, {
    name: 'General',
    priceCents: 10001,
    capacity: 1,
  }, organizer.id);
  await eventService.publish(event.id, organizer.id);
  return { repository, event, tier, organizer, attendee };
}

test('cancelling ten days before the event refunds 100% and releases seats', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const gateway = recordingGateway();
  const app = await startApp(t, { clock, paymentGateway: gateway });
  const { attendee, event, booking } = await createPaidBooking(app, clock, 10);

  const preview = await app.call(
    'GET',
    `/api/bookings/${booking.reference}/refund-preview`,
    { token: attendee.body.token },
  );
  assert.equal(preview.statusCode, 200);
  assert.deepEqual(preview.body, {
    reference: booking.reference,
    status: 'paid',
    amountCents: 10001,
    percent: 100,
    refundCents: 10001,
  });
  assert.equal(await remainingSeats(app, event.id), 0);
  assert.equal(gateway.refunds.length, 0);

  const cancelled = await app.call('POST', `/api/bookings/${booking.reference}/cancel`, {
    token: attendee.body.token,
  });
  assert.equal(cancelled.statusCode, 200);
  assert.equal(cancelled.body.status, 'refunded');
  assert.equal(cancelled.body.refundCents, 10001);
  assert.equal(gateway.refunds.length, 1);
  assert.equal(gateway.refunds[0].amountCents, 10001);
  assert.equal(await remainingSeats(app, event.id), 1);
});

test('mock gateway remembers charges and prevents refunds above the charged amount', async () => {
  const gateway = createMockPaymentGateway();
  const charge = await gateway.charge({ amountCents: 1000 });
  assert.equal(charge.success, true);
  assert.equal((await gateway.refund({
    transactionId: charge.transactionId,
    amountCents: 600,
  })).success, true);
  assert.deepEqual(await gateway.refund({
    transactionId: charge.transactionId,
    amountCents: 500,
  }), { success: false });
  assert.deepEqual(await gateway.refund({
    transactionId: 'unknown',
    amountCents: 100,
  }), { success: false });
  const restartedGateway = createMockPaymentGateway();
  const recoveredRefund = await restartedGateway.refund({
    transactionId: 'old-transaction',
    amountCents: 600,
    chargedCents: 1000,
  });
  assert.equal(recoveredRefund.success, true);
  assert.equal(typeof recoveredRefund.refundId, 'string');
  assert.deepEqual(await restartedGateway.refund({
    transactionId: 'old-transaction',
    amountCents: 500,
    chargedCents: 1000,
  }), { success: false });
});

test('a fresh gateway can refund a booking charged before a server restart', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const { repository, tier, attendee } = await createServiceFixture(t, clock);
  const oldGateway = createMockPaymentGateway();
  const oldBookingService = createBookingService(repository, oldGateway, { clock });
  const booking = await oldBookingService.create({ tierId: tier.id, quantity: 1 }, attendee.id);
  const paid = await oldBookingService.pay(
    booking.reference,
    { paymentToken: 'tok_success' },
    attendee.id,
  );
  assert.equal(paid.status, 'paid');

  const newGateway = createMockPaymentGateway();
  const refunds = [];
  const restartedGateway = {
    charge: (payment) => newGateway.charge(payment),
    refund: (refund) => {
      refunds.push(refund);
      return newGateway.refund(refund);
    },
  };
  const restartedBookingService = createBookingService(repository, restartedGateway, { clock });
  const refunded = await restartedBookingService.cancel(booking.reference, attendee.id);

  assert.equal(refunded.status, 'refunded');
  assert.deepEqual(refunds, [{
    transactionId: paid.paymentId,
    amountCents: booking.totalCents,
    chargedCents: booking.totalCents,
  }]);
  assert.equal((await repository.getTier(booking.eventId, tier.id)).remaining, 1);
});

test('simultaneous service cancellations refund and release seats exactly once', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const fixture = await createServiceFixture(t, clock);
  const repository = {
    ...fixture.repository,
    async getBooking(reference) {
      const booking = await fixture.repository.getBooking(reference);
      await new Promise((resolve) => setImmediate(resolve));
      return booking;
    },
  };
  const gateway = recordingGateway();
  const bookingService = createBookingService(repository, gateway, { clock });
  const booking = await bookingService.create(
    { tierId: fixture.tier.id, quantity: 1 },
    fixture.attendee.id,
  );
  await bookingService.pay(booking.reference, { paymentToken: 'tok_success' }, fixture.attendee.id);

  const results = await Promise.allSettled([
    bookingService.cancel(booking.reference, fixture.attendee.id),
    bookingService.cancel(booking.reference, fixture.attendee.id),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(gateway.refunds.length, 1);
  assert.equal((await fixture.repository.getTier(fixture.event.id, fixture.tier.id)).remaining, 1);
});

test('a paid refund preview keeps its recorded amount after the event starts', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const gateway = recordingGateway();
  const app = await startApp(t, { clock, paymentGateway: gateway });
  const { attendee, booking } = await createPaidBooking(app, clock, 10);
  const cancelledRefund = await app.call('POST', `/api/bookings/${booking.reference}/cancel`, {
    token: attendee.body.token,
  });
  assert.equal(cancelledRefund.body.status, 'refunded');
  clock.advance(11 * DAY);

  const refundedPreview = await app.call(
    'GET',
    `/api/bookings/${booking.reference}/refund-preview`,
    { token: attendee.body.token },
  );
  assert.deepEqual(refundedPreview.body, {
    reference: booking.reference,
    status: 'refunded',
    amountCents: 10001,
    percent: 0,
    refundCents: 10001,
  });

  const { attendee: secondAttendee, booking: secondBooking } =
    await createPaidBooking(app, clock, 1);
  const cancelledNoRefund = await app.call(
    'POST',
    `/api/bookings/${secondBooking.reference}/cancel`,
    { token: secondAttendee.body.token },
  );
  assert.equal(cancelledNoRefund.body.status, 'cancelled');
  clock.advance(2 * DAY);
  const cancelledPreview = await app.call(
    'GET',
    `/api/bookings/${secondBooking.reference}/refund-preview`,
    { token: secondAttendee.body.token },
  );
  assert.deepEqual(cancelledPreview.body, {
    reference: secondBooking.reference,
    status: 'cancelled',
    amountCents: 10001,
    percent: 0,
    refundCents: 0,
  });
});

test('cancelling three days before the event refunds half, rounded down', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const gateway = recordingGateway();
  const app = await startApp(t, { clock, paymentGateway: gateway });
  const { attendee, booking } = await createPaidBooking(app, clock, 3);

  const cancelled = await app.call('POST', `/api/bookings/${booking.reference}/cancel`, {
    token: attendee.body.token,
  });
  assert.equal(cancelled.statusCode, 200);
  assert.equal(cancelled.body.status, 'refunded');
  assert.equal(cancelled.body.refundCents, 5000);
  assert.equal(gateway.refunds[0].amountCents, 5000);
});

test('cancelling one day before the event gives no refund but releases seats', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const gateway = recordingGateway();
  const app = await startApp(t, { clock, paymentGateway: gateway });
  const { attendee, event, booking } = await createPaidBooking(app, clock, 1);

  const cancelled = await app.call('POST', `/api/bookings/${booking.reference}/cancel`, {
    token: attendee.body.token,
  });
  assert.equal(cancelled.statusCode, 200);
  assert.equal(cancelled.body.status, 'cancelled');
  assert.equal(cancelled.body.refundCents, 0);
  assert.equal(gateway.refunds.length, 0);
  assert.equal(await remainingSeats(app, event.id), 1);
});

test('cancelling after the event starts leaves a paid booking and its seats untouched', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const gateway = recordingGateway();
  const app = await startApp(t, { clock, paymentGateway: gateway });
  const { attendee, event, booking } = await createPaidBooking(app, clock, 1 / 1440);
  clock.advance(2 * MINUTE);

  const cancelled = await app.call('POST', `/api/bookings/${booking.reference}/cancel`, {
    token: attendee.body.token,
  });
  assert.equal(cancelled.statusCode, 409);
  assert.equal(cancelled.body.error.code, 'EVENT_STARTED');
  const unchanged = await app.call('GET', `/api/bookings/${booking.reference}`, {
    token: attendee.body.token,
  });
  assert.equal(unchanged.body.status, 'paid');
  assert.equal(await remainingSeats(app, event.id), 0);
  assert.equal(gateway.refunds.length, 0);
});

test('a failed gateway refund restores paid status and leaves seats taken', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const gateway = recordingGateway({ refundSuccess: false });
  const app = await startApp(t, { clock, paymentGateway: gateway });
  const { attendee, event, booking } = await createPaidBooking(app, clock, 10);

  const cancelled = await app.call('POST', `/api/bookings/${booking.reference}/cancel`, {
    token: attendee.body.token,
  });
  assert.equal(cancelled.statusCode, 502);
  assert.equal(cancelled.body.error.code, 'REFUND_FAILED');
  const unchanged = await app.call('GET', `/api/bookings/${booking.reference}`, {
    token: attendee.body.token,
  });
  assert.equal(unchanged.body.status, 'paid');
  assert.equal(unchanged.body.refundCents, 0);
  assert.equal(await remainingSeats(app, event.id), 0);
});

test('cancelling twice reports a conflict and releases seats only once', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const gateway = recordingGateway();
  const app = await startApp(t, { clock, paymentGateway: gateway });
  const { attendee, event, booking } = await createPaidBooking(app, clock, 10);
  const cancel = () => app.call('POST', `/api/bookings/${booking.reference}/cancel`, {
    token: attendee.body.token,
  });

  assert.equal((await cancel()).statusCode, 200);
  const second = await cancel();
  assert.equal(second.statusCode, 409);
  assert.equal(second.body.error.code, 'INVALID_TRANSITION');
  assert.equal(gateway.refunds.length, 1);
  assert.equal(await remainingSeats(app, event.id), 1);
});

test('three concurrent cancels win once and issue one refund', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const gateway = recordingGateway();
  const app = await startApp(t, { clock, paymentGateway: gateway });
  const { attendee, event, booking } = await createPaidBooking(app, clock, 10);
  const cancel = () => app.call('POST', `/api/bookings/${booking.reference}/cancel`, {
    token: attendee.body.token,
  });

  const results = await Promise.all([cancel(), cancel(), cancel()]);
  assert.equal(results.filter((result) => result.statusCode === 200).length, 1);
  assert.equal(results.filter((result) => result.statusCode === 409).length, 2);
  assert.equal(gateway.refunds.length, 1);
  assert.equal(await remainingSeats(app, event.id), 1);
});

test('a pay charge racing with attendee cancellation is refunded and reports INVALID_STATE', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const fixture = await createServiceFixture(t, clock);
  let chargeStarted;
  const chargeHasStarted = new Promise((resolve) => {
    chargeStarted = resolve;
  });
  let completeCharge;
  const refunds = [];
  const gateway = {
    async charge() {
      chargeStarted();
      return new Promise((resolve) => {
        completeCharge = resolve;
      });
    },
    async refund(refund) {
      refunds.push(refund);
      return { success: true, refundId: 'late-charge-refund' };
    },
  };
  const bookingService = createBookingService(fixture.repository, gateway, { clock });
  const booking = await bookingService.create(
    { tierId: fixture.tier.id, quantity: 1 },
    fixture.attendee.id,
  );
  const paying = bookingService.pay(
    booking.reference,
    { paymentToken: 'tok_success' },
    fixture.attendee.id,
  );
  await chargeHasStarted;
  const cancelled = await bookingService.cancel(booking.reference, fixture.attendee.id);
  completeCharge({ success: true, transactionId: 'charge-after-cancel' });

  await assert.rejects(paying, (error) =>
    error.code === 'INVALID_STATE' && error.message === 'Booking was cancelled'
  );
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0].chargedCents, booking.totalCents);
});
