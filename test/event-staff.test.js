import assert from 'node:assert/strict';
import test from 'node:test';
import { createFakeClock, DAY } from '../src/lib/clock.js';
import { startApp } from './helpers/http.js';

async function createPublishedEvent(app, organizer, title, clock) {
  const created = await app.call('POST', '/api/events', {
    token: organizer.body.token,
    body: {
      title,
      city: 'Lagos',
      venue: 'Gather Hall',
      startsAt: new Date(clock().getTime() + 10 * DAY).toISOString(),
    },
  });
  assert.equal(created.statusCode, 201);
  const tier = await app.call('POST', `/api/events/${created.body.id}/tiers`, {
    token: organizer.body.token,
    body: { name: 'General', priceCents: 5000, capacity: 8 },
  });
  assert.equal(tier.statusCode, 201);
  const published = await app.call('POST', `/api/events/${created.body.id}/publish`, {
    token: organizer.body.token,
  });
  assert.equal(published.statusCode, 200);
  return { event: created.body, tier: tier.body };
}

async function buyTicket(app, attendee, tier) {
  const created = await app.call('POST', '/api/bookings', {
    token: attendee.body.token,
    body: { tierId: tier.id, quantity: 1 },
  });
  assert.equal(created.statusCode, 201);
  const paid = await app.call('POST', `/api/bookings/${created.body.reference}/pay`, {
    token: attendee.body.token,
    body: { paymentToken: 'tok_success' },
  });
  assert.equal(paid.statusCode, 200);
  return paid.body;
}

function scan(app, token, eventId, code) {
  return app.call('POST', '/api/checkin', {
    token,
    body: { eventId, code },
  });
}

test('organizers cannot manage another organizer event or see its sales', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock, ticketSecret: 'event-staff-test-ticket-secret' });
  const organizerA = await app.signup('Organizer A', 'organizer');
  const organizerB = await app.signup('Organizer B', 'organizer');
  const attendee = await app.signup('Sales Attendee', 'attendee');
  const own = await createPublishedEvent(app, organizerA, 'A Event', clock);
  const others = await createPublishedEvent(app, organizerB, 'B Event', clock);
  const otherEventTicket = await buyTicket(app, attendee, others.tier);

  const privateEvents = await app.call('GET', '/api/my/events', {
    token: organizerA.body.token,
  });
  assert.deepEqual(privateEvents.body.events.map((event) => event.id), [own.event.id]);
  assert.equal(privateEvents.body.events[0].tiers[0].sold, 0);

  const publicDetails = await app.call('GET', `/api/events/${others.event.id}`, {
    token: organizerA.body.token,
  });
  assert.equal(publicDetails.statusCode, 200);
  assert.equal(Object.hasOwn(publicDetails.body.tiers[0], 'sold'), false);
  assert.equal(Object.hasOwn(publicDetails.body.tiers[0], 'capacity'), false);
  const unauthorizedScan = await scan(
    app,
    organizerA.body.token,
    others.event.id,
    otherEventTicket.ticketCode,
  );
  assert.equal(unauthorizedScan.statusCode, 403);
  const otherTicketAfterScan = await app.call(
    'GET',
    `/api/bookings/${otherEventTicket.reference}`,
    { token: attendee.body.token },
  );
  assert.equal(otherTicketAfterScan.body.status, 'paid');

  const attempts = await Promise.all([
    app.call('POST', `/api/events/${others.event.id}/tiers`, {
      token: organizerA.body.token,
      body: { name: 'Unauthorized', priceCents: 1, capacity: 1 },
    }),
    app.call('POST', `/api/events/${others.event.id}/publish`, {
      token: organizerA.body.token,
    }),
    app.call('POST', `/api/events/${others.event.id}/unpublish`, {
      token: organizerA.body.token,
    }),
    app.call('GET', `/api/events/${others.event.id}/staff`, {
      token: organizerA.body.token,
    }),
    app.call('POST', `/api/events/${others.event.id}/staff`, {
      token: organizerA.body.token,
      body: { email: 'someone@example.test' },
    }),
  ]);
  assert.ok(attempts.every((response) =>
    response.statusCode === 403 && response.body.error.code === 'FORBIDDEN'
  ));
});

test('only assigned staff check in; assignments can be removed and organizers can admit their own events', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock, ticketSecret: 'event-staff-test-ticket-secret' });
  const organizer = await app.signup('Event Organizer', 'organizer');
  const attendee = await app.signup('Ticket Holder', 'attendee');
  const staff = await app.signup('Assigned Staff', 'staff');
  const { event, tier } = await createPublishedEvent(app, organizer, 'Assigned Event', clock);
  const staffTicket = await buyTicket(app, attendee, tier);

  const noEvents = await app.call('GET', '/api/my/assigned-events', {
    token: staff.body.token,
  });
  assert.deepEqual(noEvents.body.events, []);
  const denied = await scan(app, staff.body.token, event.id, staffTicket.ticketCode);
  assert.equal(denied.statusCode, 403);
  assert.equal(denied.body.error.message, 'You are not assigned to this event.');
  const unused = await app.call('GET', `/api/bookings/${staffTicket.reference}`, {
    token: attendee.body.token,
  });
  assert.equal(unused.body.status, 'paid');

  const assigned = await app.call('POST', `/api/events/${event.id}/staff`, {
    token: organizer.body.token,
    body: { email: staff.body.user.email },
  });
  assert.equal(assigned.statusCode, 201);
  assert.equal(assigned.body.staff.email, staff.body.user.email);
  const staffList = await app.call('GET', `/api/events/${event.id}/staff`, {
    token: organizer.body.token,
  });
  assert.deepEqual(staffList.body.staff.map((member) => member.email), [staff.body.user.email]);
  const assignedEvents = await app.call('GET', '/api/my/assigned-events', {
    token: staff.body.token,
  });
  assert.deepEqual(assignedEvents.body.events.map((assignedEvent) => assignedEvent.id), [event.id]);

  const admitted = await scan(app, staff.body.token, event.id, staffTicket.ticketCode);
  assert.equal(admitted.statusCode, 200);
  assert.equal(admitted.body.admitted, true);

  const unassign = await app.call('DELETE', `/api/events/${event.id}/staff/${encodeURIComponent(staff.body.user.email)}`, {
    token: organizer.body.token,
  });
  assert.equal(unassign.statusCode, 200, JSON.stringify(unassign.body));
  assert.equal(unassign.body.removed, true);

  const organizerTicket = await buyTicket(app, attendee, tier);
  const ownerAdmitted = await scan(app, organizer.body.token, event.id, organizerTicket.ticketCode);
  assert.equal(ownerAdmitted.statusCode, 200);
  assert.equal(ownerAdmitted.body.admitted, true);

  const staffTicketAfterRemoval = await buyTicket(app, attendee, tier);
  const deniedAfterRemoval = await scan(app, staff.body.token, event.id, staffTicketAfterRemoval.ticketCode);
  assert.equal(deniedAfterRemoval.statusCode, 403);
  const stillUnused = await app.call('GET', `/api/bookings/${staffTicketAfterRemoval.reference}`, {
    token: attendee.body.token,
  });
  assert.equal(stillUnused.body.status, 'paid');
});
