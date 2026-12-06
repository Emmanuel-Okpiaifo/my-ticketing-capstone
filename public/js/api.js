import { clearSession, getSession } from './session.js';

async function request(method, path, body) {
  const headers = { accept: 'application/json' };
  const session = getSession();
  if (session?.token) {
    headers.authorization = `Bearer ${session.token}`;
  }
  const options = { method, headers };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, options);
  } catch {
    const error = new Error('Could not reach the ticketing service. Check your connection and try again.');
    error.code = 'NETWORK';
    error.status = 0;
    throw error;
  }

  let result;
  try {
    result = await response.json();
  } catch {
    result = null;
  }

  if (!response.ok) {
    const code = result?.error?.code ?? 'REQUEST_FAILED';
    const message = result?.error?.message ?? 'The request could not be completed.';
    if (response.status === 401 && code === 'UNAUTHENTICATED') {
      clearSession();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('gather:session-expired'));
      }
    }
    const error = new Error(message);
    error.status = response.status;
    error.code = code;
    error.details = result?.error?.details;
    throw error;
  }
  return result;
}

export function listEvents(criteria = {}) {
  const query = new URLSearchParams();
  for (const key of ['q', 'city', 'from', 'to', 'maxPriceCents', 'onlyAvailable', 'sort']) {
    const value = criteria?.[key];
    if (value === undefined || value === null || value === '') {
      continue;
    }
    if (key === 'onlyAvailable' && value !== true && value !== 'true') {
      continue;
    }
    query.set(key, String(value));
  }
  const queryString = query.toString();
  const suffix = queryString ? `?${queryString}` : '';
  return request('GET', `/api/events${suffix}`);
}

export function getEvent(id) {
  return request('GET', `/api/events/${encodeURIComponent(id)}`);
}

export function createBooking(input) {
  return request('POST', '/api/bookings', input);
}

export function pay(reference, paymentToken) {
  return request('POST', `/api/bookings/${encodeURIComponent(reference)}/pay`, { paymentToken });
}

export function signup(input) {
  return request('POST', '/api/auth/signup', input);
}

export function login(input) {
  return request('POST', '/api/auth/login', input);
}

export function me() {
  return request('GET', '/api/auth/me');
}

export function listMyEvents() {
  return request('GET', '/api/my/events');
}

export function listMyAssignedEvents() {
  return request('GET', '/api/my/assigned-events');
}

export function listEventStaff(eventId) {
  return request('GET', `/api/events/${encodeURIComponent(eventId)}/staff`);
}

export function assignStaffToEvent(eventId, email) {
  return request('POST', `/api/events/${encodeURIComponent(eventId)}/staff`, { email });
}

export function unassignStaffFromEvent(eventId, email) {
  return request(
    'DELETE',
    `/api/events/${encodeURIComponent(eventId)}/staff/${encodeURIComponent(email)}`,
  );
}

export function createEvent(input) {
  return request('POST', '/api/events', input);
}

export function updateEvent(eventId, input) {
  return request('PATCH', `/api/events/${encodeURIComponent(eventId)}`, input);
}

export function addTier(eventId, input) {
  return request('POST', `/api/events/${encodeURIComponent(eventId)}/tiers`, input);
}

export function publishEvent(eventId) {
  return request('POST', `/api/events/${encodeURIComponent(eventId)}/publish`);
}

export function unpublishEvent(eventId) {
  return request('POST', `/api/events/${encodeURIComponent(eventId)}/unpublish`);
}

export function listMyBookings() {
  return request('GET', '/api/bookings');
}

export function getBooking(reference) {
  return request('GET', `/api/bookings/${encodeURIComponent(reference)}`);
}

export function cancelBooking(reference) {
  return request('POST', `/api/bookings/${encodeURIComponent(reference)}/cancel`);
}

export function refundPreview(reference) {
  return request('GET', `/api/bookings/${encodeURIComponent(reference)}/refund-preview`);
}

export function joinWaitlist(input) {
  return request('POST', '/api/waitlist', input);
}

export function listMyWaitlist() {
  return request('GET', '/api/waitlist');
}

export function acceptOffer(entryId) {
  return request('POST', `/api/waitlist/${encodeURIComponent(entryId)}/accept`);
}

export function checkInTicket(input) {
  return request('POST', '/api/checkin', input);
}
