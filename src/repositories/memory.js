import { Queue } from '../domain/waitlistQueue.js';

function copyTier(tier, storedTier = tier) {
  const sold = storedTier?.sold ?? tier.sold;
  return {
    ...tier,
    sold,
    remaining: tier.capacity - sold,
    waitlist: new Queue(),
  };
}

function copyEvent(event, storedEvent = null) {
  const tiers = new Map();
  for (const [tierId, tier] of event.tiers) {
    tiers.set(tierId, copyTier(tier, storedEvent?.tiers.get(tierId) ?? tier));
  }
  if (storedEvent) {
    for (const [tierId, tier] of storedEvent.tiers) {
      if (!tiers.has(tierId)) {
        tiers.set(tierId, copyTier(tier));
      }
    }
  }
  return { ...event, tiers };
}

function copyBooking(booking) {
  return { ...booking };
}

function copyWaitlistEntry(entry) {
  return { ...entry };
}

function orderedWaitlistEntries(entries, predicate) {
  return [...entries.values()]
    .map((entry, rowid) => ({ entry, rowid }))
    .filter(({ entry }) => predicate(entry))
    .sort((left, right) =>
      left.entry.createdAt.localeCompare(right.entry.createdAt) ||
      left.rowid - right.rowid
    )
    .map(({ entry }) => copyWaitlistEntry(entry));
}

function applyChanges(booking, changes) {
  const allowed = new Set([
    'status',
    'paymentId',
    'paidAt',
    'cancelledAt',
    'cancelReason',
    'refundCents',
  ]);
  if (
    changes === null ||
    typeof changes !== 'object' ||
    Array.isArray(changes) ||
    Object.keys(changes).length === 0 ||
    Object.keys(changes).some((key) => !allowed.has(key))
  ) {
    throw new TypeError('Booking changes contain an unknown column.');
  }
  Object.assign(booking, changes);
}

export function createMemoryRepository() {
  const events = new Map();
  const bookingsByReference = new Map();
  const waitlistEntries = new Map();
  const usersById = new Map();
  const staffByEvent = new Map();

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
      const saved = copyEvent(event, events.get(event.id) ?? null);
      events.set(event.id, saved);
      return copyEvent(saved);
    },

    async updateEvent(event) {
      const stored = events.get(event.id);
      if (!stored) {
        return false;
      }
      events.set(event.id, copyEvent({
        ...stored,
        title: event.title,
        name: event.title,
        city: event.city,
        venue: event.venue,
        description: event.description,
        date: event.date,
      }, stored));
      return true;
    },

    async getEvent(eventId) {
      const event = events.get(eventId);
      return event ? copyEvent(event) : null;
    },

    async listEvents() {
      return [...events.values()].map((event) => copyEvent(event));
    },

    async assignStaffToEvent(eventId, staffUserId) {
      if (!events.has(eventId) || !usersById.has(staffUserId)) {
        throw new Error('FOREIGN KEY constraint failed');
      }
      const staffIds = staffByEvent.get(eventId) ?? new Set();
      const added = !staffIds.has(staffUserId);
      staffIds.add(staffUserId);
      staffByEvent.set(eventId, staffIds);
      return added;
    },

    async unassignStaffFromEvent(eventId, staffUserId) {
      const staffIds = staffByEvent.get(eventId);
      if (!staffIds?.delete(staffUserId)) {
        return false;
      }
      if (staffIds.size === 0) {
        staffByEvent.delete(eventId);
      }
      return true;
    },

    async isStaffAssignedToEvent(eventId, staffUserId) {
      return staffByEvent.get(eventId)?.has(staffUserId) ?? false;
    },

    async listStaffForEvent(eventId) {
      return [...(staffByEvent.get(eventId) ?? [])]
        .map((userId) => usersById.get(userId))
        .filter((user) => user?.role === 'staff')
        .map(({ id, name, email }) => ({ id, name, email }));
    },

    async listEventsForStaff(staffUserId) {
      const assigned = [];
      for (const [eventId, staffIds] of staffByEvent) {
        if (staffIds.has(staffUserId) && events.has(eventId)) {
          assigned.push(copyEvent(events.get(eventId)));
        }
      }
      return assigned.sort((left, right) =>
        left.date.localeCompare(right.date) || left.id.localeCompare(right.id)
      );
    },

    async saveTier(eventId, tier) {
      const event = events.get(eventId);
      if (!event) {
        return null;
      }
      const existingTier = event.tiers.get(tier.id);
      const saved = existingTier
        ? copyTier(tier, existingTier)
        : copyTier({ ...tier, sold: 0 });
      event.tiers.set(tier.id, saved);
      return copyTier(saved);
    },

    async getTier(eventId, tierId) {
      const tier = events.get(eventId)?.tiers.get(tierId);
      return tier ? copyTier(tier) : null;
    },

    async findTier(tierId) {
      for (const event of events.values()) {
        if (event.tiers.has(tierId)) {
          const eventCopy = copyEvent(event);
          return { event: eventCopy, tier: eventCopy.tiers.get(tierId) };
        }
      }
      return null;
    },

    async saveBooking(booking) {
      if (bookingsByReference.has(booking.reference)) {
        throw new Error('UNIQUE constraint failed: bookings.reference');
      }
      const saved = copyBooking(booking);
      bookingsByReference.set(booking.reference, saved);
      return copyBooking(saved);
    },

    async getBooking(reference) {
      const booking = bookingsByReference.get(reference);
      return booking ? copyBooking(booking) : null;
    },

    async checkInBooking(reference, checkedInAt, staffId) {
      const booking = bookingsByReference.get(reference);
      if (!booking || booking.status !== 'paid') {
        return false;
      }
      booking.status = 'checked_in';
      booking.checkedInAt = checkedInAt;
      booking.checkedInBy = staffId;
      return true;
    },

    async listBookings() {
      return [...bookingsByReference.values()].map(copyBooking);
    },

    async transitionBooking(reference, fromStatus, changes) {
      const booking = bookingsByReference.get(reference);
      if (!booking || booking.status !== fromStatus) {
        return false;
      }
      applyChanges(booking, changes);
      return true;
    },

    async listPendingBookingsBefore(cutoffIso) {
      return [...bookingsByReference.values()]
        .filter((booking) =>
          booking.status === 'pending' &&
          typeof booking.createdAt === 'string' &&
          booking.createdAt <= cutoffIso
        )
        .map(copyBooking);
    },

    async reserveSeats(eventId, tierId, quantity) {
      const tier = events.get(eventId)?.tiers.get(tierId);
      if (!tier || tier.sold + quantity > tier.capacity) {
        return false;
      }
      tier.sold += quantity;
      tier.remaining = tier.capacity - tier.sold;
      return true;
    },

    async releaseSeats(eventId, tierId, quantity) {
      const tier = events.get(eventId)?.tiers.get(tierId);
      if (!tier || tier.sold < quantity) {
        return false;
      }
      tier.sold -= quantity;
      tier.remaining = tier.capacity - tier.sold;
      return true;
    },

    async listBookingsForUser(userId) {
      return [...bookingsByReference.values()]
        .filter((booking) => booking.userId === userId)
        .reverse()
        .map((booking) => {
          const event = events.get(booking.eventId);
          const tier = event?.tiers.get(booking.tierId);
          return {
            ...copyBooking(booking),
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

    async insertWaitlistEntry(entry) {
      if (waitlistEntries.has(entry.id)) {
        throw new Error('UNIQUE constraint failed: waitlist_entries.id');
      }
      const active = [...waitlistEntries.values()].some((saved) =>
        saved.tierId === entry.tierId &&
        saved.userId === entry.userId &&
        (saved.status === 'waiting' || saved.status === 'offered')
      );
      if (active) {
        throw new Error('UNIQUE constraint failed: waitlist_entries.tier_id, waitlist_entries.user_id');
      }
      const saved = copyWaitlistEntry(entry);
      waitlistEntries.set(saved.id, saved);
      return copyWaitlistEntry(saved);
    },

    async findWaitlistEntry(id) {
      const entry = waitlistEntries.get(id);
      return entry ? copyWaitlistEntry(entry) : null;
    },

    async findActiveWaitlistEntry(tierId, userId) {
      const entry = [...waitlistEntries.values()].find((saved) =>
        saved.tierId === tierId &&
        saved.userId === userId &&
        (saved.status === 'waiting' || saved.status === 'offered')
      );
      return entry ? copyWaitlistEntry(entry) : null;
    },

    async listWaitingForTier(tierId) {
      return orderedWaitlistEntries(
        waitlistEntries,
        (entry) => entry.tierId === tierId && entry.status === 'waiting',
      );
    },

    async listWaitlistForUser(userId) {
      return orderedWaitlistEntries(
        waitlistEntries,
        (entry) => entry.userId === userId,
      );
    },

    async transitionWaitlistEntry(id, fromStatus, changes) {
      const allowed = new Set(['status', 'offeredAt', 'offerExpiresAt']);
      if (
        changes === null ||
        typeof changes !== 'object' ||
        Array.isArray(changes) ||
        Object.keys(changes).length === 0 ||
        Object.keys(changes).some((key) => !allowed.has(key))
      ) {
        throw new TypeError('Waitlist changes contain an unknown column.');
      }
      const entry = waitlistEntries.get(id);
      if (!entry || entry.status !== fromStatus) {
        return false;
      }
      Object.assign(entry, changes);
      return true;
    },

    async listOffersExpiredBefore(nowIso) {
      return orderedWaitlistEntries(
        waitlistEntries,
        (entry) =>
          entry.status === 'offered' &&
          typeof entry.offerExpiresAt === 'string' &&
          entry.offerExpiresAt <= nowIso,
      );
    },
  };
}
