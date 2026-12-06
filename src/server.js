import { randomBytes } from 'node:crypto';
import {
  AUTH_SECRET,
  BOOKING_HOLD_MINUTES,
  DATABASE_PATH,
  MAINTENANCE_INTERVAL_MS,
  OFFER_MINUTES,
  PORT,
} from './config.js';
import { closeDatabase, openDatabase } from './db/connection.js';
import { createHttpServer } from './http/app.js';
import { createSQLiteRepository } from './repositories/sqlite.js';

const database = openDatabase(DATABASE_PATH);
const authSecret = AUTH_SECRET ?? randomBytes(32).toString('base64url');
if (!AUTH_SECRET) {
  console.warn('AUTH_SECRET is not set; a temporary random secret will be used. Existing tokens will not survive a restart.');
}
const server = createHttpServer({
  repository: createSQLiteRepository(database),
  authSecret,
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
