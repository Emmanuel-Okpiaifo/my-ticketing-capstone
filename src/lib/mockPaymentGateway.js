import { randomUUID } from 'node:crypto';

export function createMockPaymentGateway() {
  const charges = new Map();

  return {
    async charge({ amountCents, decline = false }) {
      if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
        throw new TypeError('Payment amount must be a non-negative whole number of cents.');
      }
      if (decline) {
        return { success: false };
      }
      const transactionId = randomUUID();
      charges.set(transactionId, { amountCents, refundedCents: 0 });
      return { success: true, transactionId };
    },

    async refund({ transactionId, amountCents }) {
      const charge = charges.get(transactionId);
      if (
        !charge ||
        !Number.isSafeInteger(amountCents) ||
        amountCents < 0 ||
        charge.refundedCents + amountCents > charge.amountCents
      ) {
        return { success: false };
      }
      charge.refundedCents += amountCents;
      return { success: true, refundId: randomUUID() };
    },
  };
}
