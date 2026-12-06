export async function runMaintenance({ repository, bookingService, seatService, clock }) {
  if (
    !repository ||
    typeof repository.listPendingBookingsBefore !== 'function' ||
    typeof repository.listOffersExpiredBefore !== 'function' ||
    !bookingService ||
    typeof bookingService.expireOldPendingBookings !== 'function' ||
    !seatService ||
    typeof seatService.freeSeats !== 'function' ||
    typeof seatService.expireOffer !== 'function' ||
    typeof clock !== 'function'
  ) {
    throw new TypeError('Maintenance dependencies are required.');
  }
  const now = clock();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('The maintenance clock must return a valid Date.');
  }
  const expiredBookings = await bookingService.expireOldPendingBookings(now);
  const offers = await repository.listOffersExpiredBefore(now.toISOString());
  let expiredOffers = 0;
  for (const offer of offers) {
    if (await seatService.expireOffer(offer)) {
      expiredOffers += 1;
    }
  }
  return { expiredBookings, expiredOffers };
}
