import { request as httpRequest } from 'node:http';
import { closeDatabase, openDatabase } from '../../src/db/connection.js';
import { createHttpServer } from '../../src/http/app.js';
import { createSQLiteRepository } from '../../src/repositories/sqlite.js';
import { TEST_AUTH_SECRET } from './auth.js';

let signupCounter = 0;

export async function startApp(t, options = {}) {
  const database = openDatabase(':memory:');
  const repository = createSQLiteRepository(database);
  const server = createHttpServer({
    ...options,
    repository,
    authSecret: options.authSecret ?? TEST_AUTH_SECRET,
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    closeDatabase(database);
  });

  const origin = `http://127.0.0.1:${server.address().port}`;
  async function call(method, requestPath, { token, body } = {}) {
    const headers = {};
    if (token) {
      headers.authorization = token.startsWith('Bearer ') ? token : `Bearer ${token}`;
    }
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    return new Promise((resolve, reject) => {
      const request = httpRequest(
        new URL(requestPath, origin),
        { method, headers },
        (response) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let parsedBody = null;
            if (text) {
              try {
                parsedBody = JSON.parse(text);
              } catch {
                parsedBody = text;
              }
            }
            resolve({
              statusCode: response.statusCode,
              headers: response.headers,
              body: parsedBody,
              text,
            });
          });
        },
      );
      request.on('error', reject);
      if (body !== undefined) {
        request.write(JSON.stringify(body));
      }
      request.end();
    });
  }

  async function signup(name, role = 'attendee') {
    signupCounter += 1;
    return call('POST', '/api/auth/signup', {
      body: {
        name,
        email: `test-${signupCounter}@example.test`,
        password: 'valid-test-password',
        role,
      },
    });
  }

  return { server, database, repository, call, signup };
}
