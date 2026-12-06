import {
  AUTH_SECRET,
  BOOKING_HOLD_MINUTES,
  DATABASE_PATH,
  MAINTENANCE_INTERVAL_MS,
  OFFER_MINUTES,
  PORT,
  TICKET_SECRET,
} from './config.js';
import { closeDatabase, openDatabase } from './db/connection.js';
import { createHttpServer } from './http/app.js';
import { createSQLiteRepository } from './repositories/sqlite.js';

const invalidSecrets = [];
if (typeof AUTH_SECRET !== 'string' || AUTH_SECRET.length < 16) {
  invalidSecrets.push('AUTH_SECRET must be set to at least 16 characters.');
}
if (typeof TICKET_SECRET !== 'string' || TICKET_SECRET.length < 16) {
  invalidSecrets.push('TICKET_SECRET must be set to at least 16 characters.');
}
if (AUTH_SECRET && TICKET_SECRET && AUTH_SECRET === TICKET_SECRET) {
  invalidSecrets.push('AUTH_SECRET and TICKET_SECRET must be different.');
}
if (invalidSecrets.length > 0) {
  console.error(`${invalidSecrets.join('\n')}\nSet both values in .env. Generate each with: node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`);
  process.exit(1);
}

const database = openDatabase(DATABASE_PATH);
const server = createHttpServer({
  repository: createSQLiteRepository(database),
  authSecret: AUTH_SECRET,
  ticketSecret: TICKET_SECRET,
  holdMinutes: BOOKING_HOLD_MINUTES,
  offerMinutes: OFFER_MINUTES,
});

const maintenanceTimer = setInterval(() => {
  server.runMaintenance().catch((error) => {
    console.error('Ticketing maintenance failed:', error);
  });
}, MAINTENANCE_INTERVAL_MS);
maintenanceTimer.unref();

server.listen(PORT, () => {
  console.log(`Ticketing server listening on port ${PORT}`);
});

server.once('close', () => closeDatabase(database));
server.once('close', () => clearInterval(maintenanceTimer));
