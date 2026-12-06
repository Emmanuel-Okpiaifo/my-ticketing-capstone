import assert from 'node:assert/strict';
import test from 'node:test';
import {
  listSavedDemoCards,
  numberForSavedDemoCard,
  removeDemoCardToken,
  saveDemoCardToken,
} from '../public/js/savedDemoCards.js';

function memoryStorage() {
  const values = new Map();
  return {
    values,
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
  };
}

test('GatherPay demo cards save only supported test tokens and can be selected or removed', () => {
  const storage = memoryStorage();

  saveDemoCardToken('tok_success', storage);
  saveDemoCardToken('tok_declined', storage);
  saveDemoCardToken('tok_success', storage);

  assert.deepEqual(listSavedDemoCards(storage), [
    { token: 'tok_success', brand: 'Visa', last4: '4242', outcome: 'approved' },
    { token: 'tok_declined', brand: 'Visa', last4: '0002', outcome: 'declined' },
  ]);
  assert.equal(numberForSavedDemoCard('tok_success'), '4242424242424242');
  assert.doesNotMatch([...storage.values.values()][0], /4242|0002|cvv|expiry/i);
  assert.throws(() => saveDemoCardToken('tok_unknown', storage), /supported GatherPay demo test cards/);

  removeDemoCardToken('tok_success', storage);
  assert.deepEqual(listSavedDemoCards(storage), [
    { token: 'tok_declined', brand: 'Visa', last4: '0002', outcome: 'declined' },
  ]);
});
