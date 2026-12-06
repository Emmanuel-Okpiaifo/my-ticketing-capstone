import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acceptOffer,
  joinWaitlist,
  listEvents,
  listMyWaitlist,
  refundPreview,
  updateEvent,
} from '../public/js/api.js';
import { saveSession } from '../public/js/session.js';

test('Build 8 frontend API methods use the refund and waitlist routes', async (t) => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path, options) => {
    requests.push({ path, options });
    return {
      ok: true,
      status: 200,
      async json() {
        return { success: true };
      },
    };
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  assert.deepEqual(await refundPreview('REF 1'), { success: true });
  assert.deepEqual(await joinWaitlist({ tierId: 'tier-1', quantity: 2 }), { success: true });
  assert.deepEqual(await listMyWaitlist(), { success: true });
  assert.deepEqual(await acceptOffer('entry/1'), { success: true });
  assert.deepEqual(await updateEvent('event/1', { title: 'Edited' }), { success: true });

  assert.deepEqual(requests.map(({ path, options }) => [path, options.method]), [
    ['/api/bookings/REF%201/refund-preview', 'GET'],
    ['/api/waitlist', 'POST'],
    ['/api/waitlist', 'GET'],
    ['/api/waitlist/entry%2F1/accept', 'POST'],
    ['/api/events/event%2F1', 'PATCH'],
  ]);
  assert.equal(requests[1].options.body, JSON.stringify({ tierId: 'tier-1', quantity: 2 }));
  assert.equal(requests[4].options.body, JSON.stringify({ title: 'Edited' }));
});

test('a fake UNAUTHENTICATED response clears the session and dispatches the expiry event', async (t) => {
  const previous = {
    fetch: globalThis.fetch,
    localStorage: globalThis.localStorage,
    window: globalThis.window,
  };
  const values = new Map();
  globalThis.localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  globalThis.window = new EventTarget();
  globalThis.fetch = async () => ({
    ok: false,
    status: 401,
    async json() {
      return { error: { code: 'UNAUTHENTICATED', message: 'Log in first.' } };
    },
  });
  t.after(() => {
    globalThis.fetch = previous.fetch;
    if (previous.localStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = previous.localStorage;
    }
    if (previous.window === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = previous.window;
    }
  });

  saveSession({ token: 'expired-token', user: { id: 'attendee-1', role: 'attendee' } });
  let eventCount = 0;
  window.addEventListener('gather:session-expired', () => {
    eventCount += 1;
  });

  await assert.rejects(listMyWaitlist(), (error) => error.code === 'UNAUTHENTICATED');
  assert.equal(values.has('gather.session'), false);
  assert.equal(eventCount, 1);
});

test('listEvents forwards date range filters to the existing search API', async (t) => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path, options) => {
    requests.push({ path, options });
    return {
      ok: true,
      status: 200,
      async json() {
        return { events: [] };
      },
    };
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await listEvents({ q: 'jazz', from: '2026-07-12', to: '2026-07-13', sort: 'date' });

  assert.equal(
    requests[0].path,
    '/api/events?q=jazz&from=2026-07-12&to=2026-07-13&sort=date',
  );
});
