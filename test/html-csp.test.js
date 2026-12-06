import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const publicDirectory = new URL('../public/', import.meta.url);

function collectFiles(directory, extension) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const child = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, directory);
    if (entry.isDirectory()) {
      files.push(...collectFiles(child, extension));
    } else if (entry.isFile() && entry.name.endsWith(extension)) {
      files.push(child);
    }
  }
  return files;
}

test('public HTML and JavaScript comply with the CSP-safe markup rules', () => {
  const htmlFiles = collectFiles(publicDirectory, '.html');
  for (const file of htmlFiles) {
    const html = readFileSync(file, 'utf8');
    assert.match(html, /<link\b(?=[^>]*\brel="icon")(?=[^>]*href="\/favicon\.svg")[^>]*>/i, `${file.pathname}: favicon link required`);
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
    const openingScripts = [...html.matchAll(/<script\b/gi)];
    assert.equal(scripts.length, openingScripts.length, `${file.pathname}: every script tag must close`);
    for (const [, attributes, body] of scripts) {
      assert.match(attributes, /\bsrc\s*=\s*(['"])[^'"]+\1/i, `${file.pathname}: script needs src`);
      assert.equal(body.trim(), '', `${file.pathname}: script tags must not contain inline code`);
    }
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${file.pathname}: inline event handler`);
    assert.doesNotMatch(html, /\sstyle\s*=/i, `${file.pathname}: inline style`);
  }

  const forbiddenJavaScript = /\binnerHTML\b|\binsertAdjacentHTML\s*\(|\bouterHTML\b|\beval\s*\(|\bnew\s+Function\b/;
  for (const file of collectFiles(new URL('js/', publicDirectory), '.js')) {
    if (file.pathname.endsWith('/qr.js')) {
      continue;
    }
    assert.doesNotMatch(
      readFileSync(file, 'utf8'),
      forbiddenJavaScript,
      `${file.pathname}: unsafe HTML or dynamic code API`,
    );
  }

  const checkinFile = new URL('checkin.html', publicDirectory);
  assert.equal(existsSync(checkinFile), true);
  const checkin = readFileSync(checkinFile, 'utf8');
  assert.match(checkin, /<label for="event-id">Event<\/label>/);
  assert.match(checkin, /\bid="event-id"/);
  assert.match(checkin, /\bid="ticket-code"/);
  assert.match(checkin, /<button\b(?=[^>]*\bid="scan")(?=[^>]*\shidden(?:\s|>))[^>]*>/i);
  const tickets = readFileSync(new URL('tickets.html', publicDirectory), 'utf8');
  assert.match(tickets, /<dialog\b[^>]*\bid="cancel-dialog"/i);
  const login = readFileSync(new URL('login.html', publicDirectory), 'utf8');
  const signup = readFileSync(new URL('signup.html', publicDirectory), 'utf8');
  assert.match(login, /\bid="login-form"/);
  assert.doesNotMatch(login, /\bid="signup-form"/);
  assert.match(login, /href="\/signup\.html"/);
  assert.match(signup, /\bid="signup-form"/);
  assert.doesNotMatch(signup, /\bid="login-form"/);
  assert.match(signup, /Staff accounts need an organizer to assign them to an event\./);
  assert.match(signup, /href="\/login\.html"/);
  const event = readFileSync(new URL('event.html', publicDirectory), 'utf8');
  assert.match(event, /<\/form>\s*<p id="payment-success"[^>]*role="status"/);
});

test('photo credits are collapsed in a native disclosure controlled by its title', () => {
  const home = readFileSync(new URL('index.html', publicDirectory), 'utf8');
  const disclosure = home.match(/<details\b(?=[^>]*\bid="photo-credits")[^>]*>([\s\S]*?)<\/details>/i);
  assert.ok(disclosure, 'photo credits must use a details disclosure');
  assert.doesNotMatch(disclosure[0].match(/^<details\b[^>]*>/i)[0], /\sopen(?:\s|=|>)/i);
  assert.match(disclosure[1], /<summary\b[^>]*>[\s\S]*?Photo Credits[\s\S]*?<\/summary>/i);
  assert.match(disclosure[1], /<table\b[\s\S]*?<\/table>/i);
});
