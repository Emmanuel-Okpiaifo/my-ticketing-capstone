# Debugging exercise write-up

> Note: the instructor's exercise file (`docs/debugging-exercise.md`) was not available, so this write-up covers a real bug from my own project instead. It is my own bug, not the instructor's exercise.

## The symptom
While checking Build 8, I ran `npm test && npm test && npm test`. The first two runs passed (84/84). On the third run one test failed:

`✖ missing, edited and expired bearer tokens are unauthenticated` (test/auth.test.js)

No code had changed between the runs, so the test was flaky: it failed only some of the time.

## Reproduce
The test builds a "tampered" token from a real login token:

```js
const editedToken = `${organizer.body.token.slice(0, -1)}A`;
```

and expects `GET /api/auth/me` with it to return 401. Running `npm test` in a loop shows the failure on a small share of runs. It cannot be forced on demand because the token's signature is different every run (new user id and issue time each time).

## Hypotheses
1. **Time or expiry problem** (the test also uses an expired token). Checked: the expired token is signed with a fixed fake clock (`now: () => 0`, 1 second expiry), so it is always expired. Ruled out.
2. **State leaking between tests.** Checked: each test starts its own app and database through `startApp(t)`. Ruled out.
3. **The "tampered" token is sometimes not tampered at all.** Checked: the code always sets the last character of the signature to `A`. If the last character was already `A`, the token is unchanged and perfectly valid, so the server correctly returns 200 and the test fails. Confirmed.

## Root cause
The signature is 32 bytes (HMAC-SHA256), written as 43 base64url characters. The last character only carries 4 bits of data, so it can only be one of 16 characters (`A, E, I, M, Q, U, Y, c, g, k, o, s, w, 0, 4, 8`). So about 1 run in 16 the last character was already `A`, and "editing" it changed nothing. The bug was in the test, not in `src/lib/token.js`: the server was right to accept a valid token.

The unit test for `verifyToken` did not have this problem because it picks `B` when the token already ends in `A`.

## Fix
`test/auth.test.js` now edits the first character of the signature and always picks a different one:

```js
const [header, payload, signature] = organizer.body.token.split('.');
const editedToken = `${header}.${payload}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
```

The first character carries a full 6 bits, so any change really changes the signature, and the token is always rejected.

Result: `npm test` ran 20 times in a row with 0 failures on my machine, and a later full check ran it 25 times on Node 24 and 10 times on Node 22 with 0 failures. Putting the old line back brings the random failures back (roughly 1 run in 16).

## What the AI got right or wrong while debugging
- **Wrong:** the original test was written with AI help in Build 7 and looked fine, and it passed most of the time, so the bug went unnoticed for a whole build.
- **Right:** once I pasted the failing output, the AI assistant I used to review the code read `src/lib/token.js` and the test, ruled out the clock and shared state, and explained the 16-character limit on the last base64url character.
- **Lesson:** a test that "changes" data must make sure the change is real. Running the test suite several times in a row is a cheap way to catch flaky tests before a grader does.
