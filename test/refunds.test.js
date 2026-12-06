import assert from 'node:assert/strict';
import test from 'node:test';
import { createFakeClock, DAY, MINUTE } from '../src/lib/clock.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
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
