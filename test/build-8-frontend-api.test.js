import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acceptOffer,
  joinWaitlist,
  listEvents,
  listMyWaitlist,
  refundPreview,
} from '../public/js/api.js';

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

  assert.deepEqual(requests.map(({ path, options }) => [path, options.method]), [
    ['/api/bookings/REF%201/refund-preview', 'GET'],
    ['/api/waitlist', 'POST'],
    ['/api/waitlist', 'GET'],
    ['/api/waitlist/entry%2F1/accept', 'POST'],
  ]);
  assert.equal(requests[1].options.body, JSON.stringify({ tierId: 'tier-1', quantity: 2 }));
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
