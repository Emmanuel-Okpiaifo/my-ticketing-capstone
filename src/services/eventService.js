import {
  addTier as addDomainTier,
  createEvent as createDomainEvent,
  createStore,
  listEventSummaries,
  publishEvent as publishDomainEvent,
  updateEvent as updateDomainEvent,
  unpublishEvent as unpublishDomainEvent,
} from '../domain/inventory.js';
import { DomainError } from '../domain/errors.js';
import { searchEvents } from '../domain/eventSearch.js';
import { systemClock } from '../lib/clock.js';

function assertRepository(repository) {
  if (
    repository === null ||
    typeof repository !== 'object' ||
    typeof repository.saveEvent !== 'function' ||
    typeof repository.getEvent !== 'function' ||
    typeof repository.listEvents !== 'function' ||
    typeof repository.saveTier !== 'function' ||
    typeof repository.updateEvent !== 'function'
  ) {
    throw new TypeError('An event repository is required.');
  }
}

function requireOwner(event, userId) {
  if (event.organizerId !== userId) {
    throw new DomainError('You are not allowed to manage this event.', 'FORBIDDEN');
  }
}

function summaryForApi(summary, { includeSales = false } = {}) {
  const { date, ...event } = summary;
  return {
    ...event,
    tiers: includeSales
      ? event.tiers
      : event.tiers.map(({ sold, capacity, ...tier }) => tier),
    startsAt: date,
  };
}

export function createEventService(repository, { clock = systemClock } = {}) {
  assertRepository(repository);
  if (typeof clock !== 'function') {
    throw new TypeError('A clock function is required.');
  }

  return {
    async create(input, organizerId) {
      const domainStore = createStore();
      const event = createDomainEvent(domainStore, {
        title: input?.title,
        city: input?.city,
        venue: input?.venue,
        description: input?.description,
        date: input?.startsAt ?? input?.date,
      }, clock());
      event.organizerId = organizerId;
      await repository.saveEvent(event);
      return summaryForApi(listEventSummaries(domainStore, { publishedOnly: false })
        .find((summary) => summary.id === event.id));
    },

    async update(eventId, input, organizerId) {
      const event = await repository.getEvent(eventId);
      if (!event) {
        throw new DomainError(`Event "${eventId}" was not found.`, 'NOT_FOUND');
      }
      requireOwner(event, organizerId);
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('Event details must be an object.', 'VALIDATION');
      }
      const has = (key) => Object.prototype.hasOwnProperty.call(input, key);
      const domainStore = createStore();
      domainStore.events.set(event.id, event);
      const updated = updateDomainEvent(domainStore, eventId, {
        title: has('title') ? input.title : event.title,
        city: has('city') ? input.city : event.city,
        venue: has('venue') ? input.venue : event.venue,
        description: has('description') ? input.description : undefined,
        date: has('startsAt') ? input.startsAt : has('date') ? input.date : event.date,
      }, clock());
      if (!await repository.updateEvent(updated)) {
        throw new DomainError(`Event "${eventId}" was not found.`, 'NOT_FOUND');
      }
      const summary = listEventSummaries(domainStore, { publishedOnly: false })
        .find((candidate) => candidate.id === eventId);
      return summaryForApi(summary);
    },

    async addTier(eventId, input, organizerId) {
      const event = await repository.getEvent(eventId);
      if (!event) {
        throw new DomainError(`Event "${eventId}" was not found.`, 'NOT_FOUND');
      }
      requireOwner(event, organizerId);
      const domainStore = createStore();
      domainStore.events.set(event.id, event);
      const tier = addDomainTier(domainStore, eventId, input);
      await repository.saveTier(eventId, tier);
      return {
        id: tier.id,
        eventId,
        name: tier.name,
        priceCents: tier.priceCents,
        capacity: tier.capacity,
        sold: tier.sold,
        seatsLeft: tier.remaining,
      };
    },

    async publish(eventId, organizerId) {
      const event = await repository.getEvent(eventId);
      if (!event) {
        throw new DomainError(`Event "${eventId}" was not found.`, 'NOT_FOUND');
      }
      requireOwner(event, organizerId);
      const domainStore = createStore();
      domainStore.events.set(event.id, event);
      publishDomainEvent(domainStore, eventId);
      await repository.saveEvent(event);
      return { id: event.id, status: 'published' };
    },

    async unpublish(eventId, organizerId) {
      const event = await repository.getEvent(eventId);
      if (!event) {
        throw new DomainError(`Event "${eventId}" was not found.`, 'NOT_FOUND');
      }
      requireOwner(event, organizerId);
      const domainStore = createStore();
      domainStore.events.set(event.id, event);
      unpublishDomainEvent(domainStore, eventId);
      await repository.saveEvent(event);
      return { id: event.id, status: 'draft' };
    },

    async list(query) {
      const domainStore = createStore();
      const events = await repository.listEvents();
      for (const event of events) {
        domainStore.events.set(event.id, event);
      }
      const now = clock().getTime();
      const summaries = listEventSummaries(domainStore)
        .filter((summary) => Date.parse(summary.date) > now);
      const criteria = {};
      if (query.has('q')) criteria.q = query.get('q');
      if (query.has('city')) criteria.city = query.get('city');
      if (query.has('from')) criteria.from = query.get('from');
      if (query.has('to')) criteria.to = query.get('to');
      if (query.has('maxPriceCents')) {
        const maxPriceCents = query.get('maxPriceCents');
        if (!/^\d+$/.test(maxPriceCents)) {
          throw new DomainError('maxPriceCents must be a whole number of cents.', 'VALIDATION');
        }
        criteria.maxPriceCents = Number(maxPriceCents);
      }
      if (query.has('onlyAvailable')) {
        const onlyAvailable = query.get('onlyAvailable');
        if (onlyAvailable !== 'true' && onlyAvailable !== 'false') {
          throw new DomainError('onlyAvailable must be true or false.', 'VALIDATION');
        }
        criteria.onlyAvailable = onlyAvailable === 'true';
      }
      const sortBy = query.get('sort') ?? 'date';
      return searchEvents(summaries, criteria, sortBy).map((summary) => summaryForApi(summary));
    },

    async get(eventId, userId) {
      const event = await repository.getEvent(eventId);
      if (!event || (!event.published && event.organizerId !== userId)) {
        throw new DomainError(`Event "${eventId}" was not found.`, 'NOT_FOUND');
      }
      const domainStore = createStore();
      domainStore.events.set(event.id, event);
      const summary = listEventSummaries(domainStore, { publishedOnly: false })[0];
      return summaryForApi(summary, { includeSales: event.organizerId === userId });
    },

    async listForOrganizer(organizerId) {
      const domainStore = createStore();
      const events = await repository.listEvents();
      for (const event of events) {
        if (event.organizerId === organizerId) {
          domainStore.events.set(event.id, event);
        }
      }
      return listEventSummaries(domainStore, { publishedOnly: false })
        .map((summary) => summaryForApi(summary, { includeSales: true }));
    },

    async listForStaff(staffUserId) {
      if (typeof repository.listEventsForStaff !== 'function') {
        throw new TypeError('The event repository cannot list staff assignments.');
      }
      const domainStore = createStore();
      for (const event of await repository.listEventsForStaff(staffUserId)) {
        domainStore.events.set(event.id, event);
      }
      return listEventSummaries(domainStore, { publishedOnly: false })
        .map((summary) => summaryForApi(summary));
    },

    async listStaff(eventId, organizerId) {
      const event = await repository.getEvent(eventId);
      if (!event) {
        throw new DomainError(`Event "${eventId}" was not found.`, 'NOT_FOUND');
      }
      requireOwner(event, organizerId);
      if (typeof repository.listStaffForEvent !== 'function') {
        throw new TypeError('The event repository cannot list staff assignments.');
      }
      return repository.listStaffForEvent(eventId);
    },

    async assignStaff(eventId, email, organizerId) {
      const event = await repository.getEvent(eventId);
      if (!event) {
        throw new DomainError(`Event "${eventId}" was not found.`, 'NOT_FOUND');
      }
      requireOwner(event, organizerId);
      if (typeof email !== 'string' || email.trim() === '') {
        throw new DomainError('A staff email is required.', 'VALIDATION');
      }
      const staff = await repository.findUserByEmail(email.trim().toLowerCase());
      if (!staff || staff.role !== 'staff') {
        throw new DomainError('An existing staff account with that email was not found.', 'NOT_FOUND');
      }
      if (typeof repository.assignStaffToEvent !== 'function') {
        throw new TypeError('The event repository cannot assign staff.');
      }
      await repository.assignStaffToEvent(eventId, staff.id);
      return { id: staff.id, name: staff.name, email: staff.email };
    },

    async unassignStaff(eventId, email, organizerId) {
      const event = await repository.getEvent(eventId);
      if (!event) {
        throw new DomainError(`Event "${eventId}" was not found.`, 'NOT_FOUND');
      }
      requireOwner(event, organizerId);
      if (typeof email !== 'string' || email.trim() === '') {
        throw new DomainError('A staff email is required.', 'VALIDATION');
      }
      const staff = await repository.findUserByEmail(email.trim().toLowerCase());
      if (!staff || staff.role !== 'staff') {
        throw new DomainError('An existing staff account with that email was not found.', 'NOT_FOUND');
      }
      if (typeof repository.unassignStaffFromEvent !== 'function') {
        throw new TypeError('The event repository cannot unassign staff.');
      }
      const removed = await repository.unassignStaffFromEvent(eventId, staff.id);
      return { id: staff.id, email: staff.email, removed };
    },
  };
}
