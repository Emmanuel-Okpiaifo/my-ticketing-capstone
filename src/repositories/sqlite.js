import { Queue } from '../domain/waitlistQueue.js';

function mapTier(row) {
  return {
    id: row.id,
    name: row.name,
    priceCents: row.price_cents,
    capacity: row.capacity,
    sold: row.sold,
    remaining: row.capacity - row.sold,
    waitlist: new Queue(),
  };
}

function loadEvent(database, row) {
  if (!row) {
    return null;
  }
  const event = {
    id: row.id,
    title: row.title,
    name: row.title,
    city: row.city,
    venue: row.venue,
    description: row.description ?? '',
    date: row.starts_at,
    published: row.published === 1,
    organizerId: row.organizer_id,
    tiers: new Map(),
  };
  const tierRows = database.prepare(
    'SELECT id, name, price_cents, capacity, sold FROM ticket_tiers WHERE event_id = ?',
  ).all(event.id);
  for (const tierRow of tierRows) {
    const tier = mapTier(tierRow);
    event.tiers.set(tier.id, tier);
  }
  return event;
}

function mapBooking(row) {
  return {
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    eventId: row.event_id,
    tierId: row.tier_id,
    quantity: row.quantity,
    totalCents: row.total_cents,
    status: row.status,
    ...(row.payment_id === null ? {} : { paymentId: row.payment_id }),
    createdAt: row.created_at,
    paidAt: row.paid_at,
    cancelledAt: row.cancelled_at,
    cancelReason: row.cancel_reason,
    refundCents: row.refund_cents,
    checkedInAt: row.checked_in_at,
  };
}

function mapWaitlistEntry(row) {
  return {
    id: row.id,
    eventId: row.event_id,
    tierId: row.tier_id,
    userId: row.user_id,
    quantity: row.quantity,
    status: row.status,
    createdAt: row.created_at,
    offeredAt: row.offered_at,
    offerExpiresAt: row.offer_expires_at,
  };
}

const BOOKING_CHANGE_COLUMNS = Object.freeze({
  status: 'status',
  paymentId: 'payment_id',
  paidAt: 'paid_at',
  cancelledAt: 'cancelled_at',
  cancelReason: 'cancel_reason',
  refundCents: 'refund_cents',
});

const WAITLIST_CHANGE_COLUMNS = Object.freeze({
  status: 'status',
  offeredAt: 'offered_at',
  offerExpiresAt: 'offer_expires_at',
});

export function createSQLiteRepository(database) {
  if (!database || typeof database.prepare !== 'function') {
    throw new TypeError('An open SQLite database is required.');
  }

  const findEvent = database.prepare(
    'SELECT id, organizer_id, title, city, venue, description, starts_at, published FROM events WHERE id = ?',
  );

  return {
    async insertUser(user) {
      database.prepare(
        'INSERT INTO users (id, name, email, role, password_hash) VALUES (?, ?, ?, ?, ?)',
      ).run(user.id, user.name, user.email, user.role, user.passwordHash ?? null);
      return user;
    },

    async findUserByEmail(email) {
      const row = database.prepare(
        'SELECT id, name, email, role, password_hash FROM users WHERE email = ?',
      ).get(email);
      return row
        ? { id: row.id, name: row.name, email: row.email, role: row.role, passwordHash: row.password_hash }
        : null;
    },

    async findUserById(userId) {
      const row = database.prepare(
        'SELECT id, name, email, role, password_hash FROM users WHERE id = ?',
      ).get(userId);
      return row
        ? { id: row.id, name: row.name, email: row.email, role: row.role, passwordHash: row.password_hash }
        : null;
    },

    async saveEvent(event) {
      database.prepare(`
        INSERT INTO events (id, organizer_id, title, city, venue, description, starts_at, published)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          organizer_id = excluded.organizer_id,
          title = excluded.title,
          city = excluded.city,
          venue = excluded.venue,
          description = excluded.description,
          starts_at = excluded.starts_at,
          published = excluded.published
      `).run(
        event.id,
        event.organizerId,
        event.title,
        event.city,
        event.venue,
        event.description ?? '',
        event.date,
        event.published ? 1 : 0,
      );

      const updateTier = database.prepare(
        'UPDATE ticket_tiers SET name = ?, price_cents = ?, capacity = ? WHERE id = ? AND event_id = ?',
      );
      for (const tier of event.tiers.values()) {
        updateTier.run(
          tier.name,
          tier.priceCents,
          tier.capacity,
          tier.id,
          event.id,
        );
      }
      return event;
    },

    async updateEvent(event) {
      const result = database.prepare(`
        UPDATE events
        SET title = ?, city = ?, venue = ?, description = ?, starts_at = ?
        WHERE id = ?
      `).run(
        event.title,
        event.city,
        event.venue,
        event.description,
        event.date,
        event.id,
      );
      return result.changes === 1;
    },

    async getEvent(eventId) {
      return loadEvent(database, findEvent.get(eventId));
    },

    async listEvents() {
      const rows = database.prepare(
        'SELECT id, organizer_id, title, city, venue, description, starts_at, published FROM events',
      ).all();
      return rows.map((row) => loadEvent(database, row));
    },

    async assignStaffToEvent(eventId, staffUserId) {
      const result = database.prepare(
        'INSERT OR IGNORE INTO event_staff (event_id, staff_user_id) VALUES (?, ?)',
      ).run(eventId, staffUserId);
      return result.changes === 1;
    },

    async unassignStaffFromEvent(eventId, staffUserId) {
      const result = database.prepare(
        'DELETE FROM event_staff WHERE event_id = ? AND staff_user_id = ?',
      ).run(eventId, staffUserId);
      return result.changes === 1;
    },

    async isStaffAssignedToEvent(eventId, staffUserId) {
      return Boolean(database.prepare(
        'SELECT 1 FROM event_staff WHERE event_id = ? AND staff_user_id = ?',
      ).get(eventId, staffUserId));
    },

    async listStaffForEvent(eventId) {
      return database.prepare(`
        SELECT u.id, u.name, u.email
        FROM event_staff es
        JOIN users u ON u.id = es.staff_user_id
        WHERE es.event_id = ? AND u.role = 'staff'
        ORDER BY u.name COLLATE NOCASE, u.email COLLATE NOCASE
      `).all(eventId);
    },

    async listEventsForStaff(staffUserId) {
      const rows = database.prepare(`
        SELECT e.id, e.organizer_id, e.title, e.city, e.venue, e.description, e.starts_at, e.published
        FROM events e
        JOIN event_staff es ON es.event_id = e.id
        WHERE es.staff_user_id = ?
        ORDER BY e.starts_at, e.id
      `).all(staffUserId);
      return rows.map((row) => loadEvent(database, row));
    },

    async saveTier(eventId, tier) {
      database.prepare(`
        INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          price_cents = excluded.price_cents,
          capacity = excluded.capacity
      `).run(
        tier.id,
        eventId,
        tier.name,
        tier.priceCents,
        tier.capacity,
      );
      return tier;
    },

    async getTier(eventId, tierId) {
      const row = database.prepare(
        'SELECT id, name, price_cents, capacity, sold FROM ticket_tiers WHERE event_id = ? AND id = ?',
      ).get(eventId, tierId);
      return row ? mapTier(row) : null;
    },

    async reserveSeats(eventId, tierId, quantity) {
      const result = database.prepare(
        'UPDATE ticket_tiers SET sold = sold + ? WHERE event_id = ? AND id = ? AND sold + ? <= capacity',
      ).run(quantity, eventId, tierId, quantity);
      return result.changes === 1;
    },

    async releaseSeats(eventId, tierId, quantity) {
      const result = database.prepare(
        'UPDATE ticket_tiers SET sold = sold - ? WHERE event_id = ? AND id = ? AND sold >= ?',
      ).run(quantity, eventId, tierId, quantity);
      return result.changes === 1;
    },

    async findTier(tierId) {
      const row = database.prepare(
        'SELECT event_id FROM ticket_tiers WHERE id = ?',
      ).get(tierId);
      if (!row) {
        return null;
      }
      const event = loadEvent(database, findEvent.get(row.event_id));
      // Preserve the asynchronous read/write gap so the pre-fix race can be reproduced.
      await new Promise((resolve) => setImmediate(resolve));
      return event ? { event, tier: event.tiers.get(tierId) } : null;
    },

    async saveBooking(booking) {
      database.prepare(`
        INSERT INTO bookings (
          id, reference, user_id, event_id, tier_id, quantity, total_cents, status,
          payment_id, created_at, paid_at, cancelled_at, cancel_reason, refund_cents,
          checked_in_at, checked_in_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        booking.id,
        booking.reference,
        booking.userId,
        booking.eventId,
        booking.tierId,
        booking.quantity,
        booking.totalCents,
        booking.status,
        booking.paymentId ?? null,
        booking.createdAt,
        booking.paidAt ?? null,
        booking.cancelledAt ?? null,
        booking.cancelReason ?? null,
        booking.refundCents ?? 0,
        booking.checkedInAt ?? null,
        booking.checkedInBy ?? null,
      );
      return booking;
    },

    async checkInBooking(reference, checkedInAt, staffId) {
      const result = database.prepare(`
        UPDATE bookings
        SET status = 'checked_in', checked_in_at = ?, checked_in_by = ?
        WHERE reference = ? AND status = 'paid'
      `).run(checkedInAt, staffId, reference);
      return result.changes === 1;
    },

    async transitionBooking(reference, fromStatus, changes) {
      if (
        changes === null ||
        typeof changes !== 'object' ||
        Array.isArray(changes) ||
        Object.keys(changes).some((key) => !Object.hasOwn(BOOKING_CHANGE_COLUMNS, key))
      ) {
        throw new TypeError('Booking changes contain an unknown column.');
      }
      const entries = Object.entries(changes);
      if (entries.length === 0) {
        throw new TypeError('At least one booking change is required.');
      }
      const assignments = entries.map(([key]) => `${BOOKING_CHANGE_COLUMNS[key]} = ?`).join(', ');
      const values = entries.map(([, value]) => value ?? null);
      const result = database.prepare(
        `UPDATE bookings SET ${assignments} WHERE reference = ? AND status = ?`,
      ).run(...values, reference, fromStatus);
      return result.changes === 1;
    },

    async getBooking(reference) {
      const row = database.prepare(`
        SELECT id, reference, user_id, event_id, tier_id, quantity, total_cents, status,
          payment_id, created_at, paid_at, cancelled_at, cancel_reason, refund_cents,
          checked_in_at, checked_in_by
        FROM bookings WHERE reference = ?
      `).get(reference);
      return row ? mapBooking(row) : null;
    },

    async listBookings() {
      const rows = database.prepare(`
        SELECT id, reference, user_id, event_id, tier_id, quantity, total_cents, status,
          payment_id, created_at, paid_at, cancelled_at, cancel_reason, refund_cents,
          checked_in_at, checked_in_by
        FROM bookings
      `).all();
      return rows.map(mapBooking);
    },

    async listPendingBookingsBefore(cutoffIso) {
      const rows = database.prepare(`
        SELECT id, reference, user_id, event_id, tier_id, quantity, total_cents, status,
          payment_id, created_at, paid_at, cancelled_at, cancel_reason, refund_cents,
          checked_in_at, checked_in_by
        FROM bookings
        WHERE status = 'pending' AND created_at <= ?
        ORDER BY created_at ASC
      `).all(cutoffIso);
      return rows.map(mapBooking);
    },

    async listBookingsForUser(userId) {
      const rows = database.prepare(`
        SELECT b.id, b.reference, b.user_id, b.event_id, b.tier_id, b.quantity,
          b.total_cents, b.status, b.payment_id, b.created_at, b.paid_at,
          b.cancelled_at, b.cancel_reason, b.refund_cents, b.checked_in_at,
          b.checked_in_by,
          e.title AS event_title, e.city AS event_city, e.venue AS event_venue,
          e.starts_at AS event_starts_at, t.name AS tier_name
        FROM bookings b
        JOIN events e ON e.id = b.event_id
        JOIN ticket_tiers t ON t.id = b.tier_id AND t.event_id = b.event_id
        WHERE b.user_id = ?
        ORDER BY b.rowid DESC
      `).all(userId);
      return rows.map((row) => ({
        ...mapBooking(row),
        event: {
          id: row.event_id,
          title: row.event_title,
          city: row.event_city,
          venue: row.event_venue,
          startsAt: row.event_starts_at,
        },
        tierName: row.tier_name,
      }));
    },

    async insertWaitlistEntry(entry) {
      database.prepare(`
        INSERT INTO waitlist_entries (
          id, event_id, tier_id, user_id, quantity, status,
          created_at, offered_at, offer_expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        entry.id,
        entry.eventId,
        entry.tierId,
        entry.userId,
        entry.quantity,
        entry.status,
        entry.createdAt,
        entry.offeredAt ?? null,
        entry.offerExpiresAt ?? null,
      );
      return mapWaitlistEntry({
        ...entry,
        event_id: entry.eventId,
        tier_id: entry.tierId,
        user_id: entry.userId,
        created_at: entry.createdAt,
        offered_at: entry.offeredAt ?? null,
        offer_expires_at: entry.offerExpiresAt ?? null,
      });
    },

    async findWaitlistEntry(id) {
      const row = database.prepare(`
        SELECT id, event_id, tier_id, user_id, quantity, status,
          created_at, offered_at, offer_expires_at
        FROM waitlist_entries WHERE id = ?
      `).get(id);
      return row ? mapWaitlistEntry(row) : null;
    },

    async findActiveWaitlistEntry(tierId, userId) {
      const row = database.prepare(`
        SELECT id, event_id, tier_id, user_id, quantity, status,
          created_at, offered_at, offer_expires_at
        FROM waitlist_entries
        WHERE tier_id = ? AND user_id = ? AND status IN ('waiting', 'offered')
      `).get(tierId, userId);
      return row ? mapWaitlistEntry(row) : null;
    },

    async listWaitingForTier(tierId) {
      const rows = database.prepare(`
        SELECT id, event_id, tier_id, user_id, quantity, status,
          created_at, offered_at, offer_expires_at
        FROM waitlist_entries
        WHERE tier_id = ? AND status = 'waiting'
        ORDER BY created_at ASC, rowid ASC
      `).all(tierId);
      return rows.map(mapWaitlistEntry);
    },

    async listWaitlistForUser(userId) {
      const rows = database.prepare(`
        SELECT id, event_id, tier_id, user_id, quantity, status,
          created_at, offered_at, offer_expires_at
        FROM waitlist_entries
        WHERE user_id = ?
        ORDER BY created_at ASC, rowid ASC
      `).all(userId);
      return rows.map(mapWaitlistEntry);
    },

    async transitionWaitlistEntry(id, fromStatus, changes) {
      if (
        changes === null ||
        typeof changes !== 'object' ||
        Array.isArray(changes) ||
        Object.keys(changes).some((key) => !Object.hasOwn(WAITLIST_CHANGE_COLUMNS, key))
      ) {
        throw new TypeError('Waitlist changes contain an unknown column.');
      }
      const entries = Object.entries(changes);
      if (entries.length === 0) {
        throw new TypeError('At least one waitlist change is required.');
      }
      const assignments = entries.map(([key]) => `${WAITLIST_CHANGE_COLUMNS[key]} = ?`).join(', ');
      const values = entries.map(([, value]) => value ?? null);
      const result = database.prepare(
        `UPDATE waitlist_entries SET ${assignments} WHERE id = ? AND status = ?`,
      ).run(...values, id, fromStatus);
      return result.changes === 1;
    },

    async listOffersExpiredBefore(nowIso) {
      const rows = database.prepare(`
        SELECT id, event_id, tier_id, user_id, quantity, status,
          created_at, offered_at, offer_expires_at
        FROM waitlist_entries
        WHERE status = 'offered' AND offer_expires_at <= ?
        ORDER BY offer_expires_at ASC, rowid ASC
      `).all(nowIso);
      return rows.map(mapWaitlistEntry);
    },
  };
}
