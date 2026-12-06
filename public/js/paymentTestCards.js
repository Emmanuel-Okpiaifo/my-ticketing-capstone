export const TEST_PAYMENT_CARDS = Object.freeze([
  Object.freeze({
    number: '4242424242424242',
    token: 'tok_success',
    brand: 'Visa',
    last4: '4242',
    outcome: 'approved',
  }),
  Object.freeze({
    number: '4000000000000002',
    token: 'tok_declined',
    brand: 'Visa',
    last4: '0002',
    outcome: 'declined',
  }),
]);

const cardsByNumber = new Map(TEST_PAYMENT_CARDS.map((card) => [card.number, card]));
const cardsByToken = new Map(TEST_PAYMENT_CARDS.map((card) => [card.token, card]));

export function paymentTokenForCardNumber(cardNumber) {
  const normalizedNumber = String(cardNumber).replace(/\s/g, '');
  const card = cardsByNumber.get(normalizedNumber);
  if (!card) {
    const error = new Error('Enter one of the displayed GatherPay demo test card numbers.');
    error.code = 'VALIDATION';
    error.status = 400;
    throw error;
  }
  return card.token;
}

export function testCardForToken(token) {
  return cardsByToken.get(token) ?? null;
}
