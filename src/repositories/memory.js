export function createMemoryRepository() {
  const events = new Map();
  const bookingsByReference = new Map();
  const usersById = new Map();

  return {
    async insertUser(user) {
      if ([...usersById.values()].some((entry) => entry.email === user.email)) {
        throw new Error('UNIQUE constraint failed: users.email');
      }
      if (usersById.has(user.id)) {
        throw new Error('UNIQUE constraint failed: users.id');
      }
      usersById.set(user.id, { ...user });
      return { ...user };
    },

    async findUserByEmail(email) {
      const user = [...usersById.values()].find((entry) => entry.email === email);
      return user ? { ...user } : null;
    },

    async findUserById(userId) {
      const user = usersById.get(userId);
      return user ? { ...user } : null;
    },

    async saveEvent(event) {
      events.set(event.id, event);
      return event;
    },

    async getEvent(eventId) {
      return events.get(eventId) ?? null;
    },

    async listEvents() {
      return [...events.values()];
    },

    async saveTier(eventId, tier) {
      const event = events.get(eventId);
      if (!event) {
        return null;
      }
      event.tiers.set(tier.id, tier);
      return tier;
    },

    async getTier(eventId, tierId) {
      return events.get(eventId)?.tiers.get(tierId) ?? null;
    },

    async findTier(tierId) {
      for (const event of events.values()) {
        const tier = event.tiers.get(tierId);
        if (tier) {
          return { event, tier };
        }
      }
      return null;
    },

    async saveBooking(booking) {
      bookingsByReference.set(booking.reference, booking);
      return booking;
    },

    async getBooking(reference) {
      return bookingsByReference.get(reference) ?? null;
    },

    async listBookings() {
      return [...bookingsByReference.values()];
    },

    async listBookingsForUser(userId) {
      return [...bookingsByReference.values()]
        .filter((booking) => booking.userId === userId)
        .reverse()
        .map((booking) => {
          const event = events.get(booking.eventId);
          const tier = event?.tiers.get(booking.tierId);
          return {
            ...booking,
            event: event
              ? {
                  id: event.id,
                  title: event.title,
                  city: event.city,
                  venue: event.venue,
                  startsAt: event.date,
                }
              : null,
            tierName: tier?.name ?? null,
          };
        });
    },
  };
}
