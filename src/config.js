import path from 'node:path';

function parsePort(value) {
  if (value === undefined || value === '') {
    return 3000;
  }

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  return port;
}

export const PORT = parsePort(process.env.PORT);
export const DATABASE_PATH = process.env.DATABASE_PATH ?? path.resolve('data', 'ticketing.db');
export const AUTH_SECRET = process.env.AUTH_SECRET || undefined;
export const TICKET_SECRET = process.env.TICKET_SECRET || undefined;
export const BOOKING_HOLD_MINUTES = parsePositiveInteger(process.env.BOOKING_HOLD_MINUTES, 10, 'BOOKING_HOLD_MINUTES');
export const OFFER_MINUTES = parsePositiveInteger(process.env.OFFER_MINUTES, 15, 'OFFER_MINUTES');
export const MAINTENANCE_INTERVAL_MS = parsePositiveInteger(
  process.env.MAINTENANCE_INTERVAL_MS,
  30000,
  'MAINTENANCE_INTERVAL_MS',
);

function parsePositiveInteger(value, defaultValue, label) {
  if (value === undefined || value === '') {
    return defaultValue;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive whole number.`);
  }
  return parsed;
}
