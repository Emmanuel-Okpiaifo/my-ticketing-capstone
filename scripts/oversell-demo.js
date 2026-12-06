import { randomBytes } from 'node:crypto';
import { closeDatabase, openDatabase } from '../src/db/connection.js';
import { createSQLiteRepository } from '../src/repositories/sqlite.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';
import { createAuthService } from '../src/services/authService.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';

const ATTEMPTS = 50;
const database = openDatabase(':memory:');
const repository = createSQLiteRepository(database);
const authService = createAuthService({
  repository,
  authSecret: randomBytes(32).toString('base64url'),
});
const eventService = createEventService(repository);
const bookingService = createBookingService(repository, createMockPaymentGateway());

try {
  const organizer = await authService.signup({
    name: 'Oversell Demo Organizer',
    email: 'oversell-organizer@example.test',
    password: 'oversell-demo-password',
    role: 'organizer',
  });
  const attendee = await authService.signup({
    name: 'Oversell Demo Attendee',
    email: 'oversell-attendee@example.test',
    password: 'oversell-demo-password',
    role: 'attendee',
  });
  const event = await eventService.create({
    title: 'Last seat demonstration',
    city: 'Lagos',
    venue: 'Test Hall',
    startsAt: '2027-03-20T17:00:00Z',
  }, organizer.user.id);
  const tier = await eventService.addTier(event.id, {
    name: 'Last seat',
    priceCents: 1000,
    capacity: 1,
  }, organizer.user.id);
  await eventService.publish(event.id, organizer.user.id);

  const attempts = await Promise.all(
    Array.from({ length: ATTEMPTS }, (_, index) =>
      bookingService.create({ tierId: tier.id, quantity: 1 }, attendee.user.id)
        .then((booking) => ({ success: true, booking }))
        .catch((error) => ({ success: false, error })),
    ),
  );
  const successfulBookings = attempts.filter((result) => result.success);
  const soldOutBookings = attempts.filter(
    (result) => !result.success && result.error.code === 'SOLD_OUT',
  );
  const storedEvent = await repository.getEvent(event.id);
  const storedTier = storedEvent.tiers.get(tier.id);
  const ticketsBooked = successfulBookings.reduce(
    (total, result) => total + result.booking.quantity,
    0,
  );

  console.log(`Booking requests: ${ATTEMPTS}`);
  console.log(`Bookings succeeded: ${successfulBookings.length}`);
  console.log(`Bookings rejected as SOLD_OUT: ${soldOutBookings.length}`);
  console.log(`Tickets in successful bookings: ${ticketsBooked}`);
  console.log(`Seats recorded as sold: ${storedTier.sold}`);
} finally {
  closeDatabase(database);
}
