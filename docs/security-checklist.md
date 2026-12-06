# Security checklist

| What | How | Where (file) | Test |
| --- | --- | --- | --- |
| Passwords | Passwords use salted scrypt hashes; comparison uses `timingSafeEqual`. | `src/lib/password.js`, `src/services/authService.js` | `test/auth.test.js` |
| Login guessing | Unknown emails and wrong passwords return the same `INVALID_CREDENTIALS`; after 10 attempts per minute per IP, requests receive 429 and `Retry-After`. | `src/services/authService.js`, `src/http/app.js`, `src/lib/rateLimit.js` | `test/auth.test.js`, `test/checkin.test.js` |
| Who is calling | HS256 tokens use `AUTH_SECRET` and expire after 28,800 seconds (8 hours). | `src/lib/token.js`, `src/http/guards.js` | `test/auth.test.js` |
| What callers may do | Roles and booking/event ownership are checked on the server. | `src/http/guards.js`, `src/http/routes.js`, `src/services/bookingService.js`, `src/services/eventService.js` | `test/auth.test.js` |
| Fake tickets | Ticket codes sign the reference and issue time with HMAC-SHA256 using `TICKET_SECRET`; verification uses `timingSafeEqual`. | `src/lib/ticketToken.js`, `src/services/checkinService.js` | `test/checkin.test.js` |
| Personal data in QR codes | The signed payload contains only the booking reference and issue time, never attendee name or email. | `src/lib/ticketToken.js` | `test/checkin.test.js` |
| Entering twice | A single conditional `UPDATE ... WHERE status = 'paid'` admits only one scan; the test makes 10 simultaneous scans. | `src/repositories/sqlite.js` (`checkInBooking`) | `test/checkin.test.js` |
| Check-in flooding | Check-in is limited to 60 requests per minute per socket IP. | `src/http/app.js`, `src/lib/rateLimit.js` | `test/checkin.test.js` |
| Overselling and double release | Conditional seat-reservation and seat-release updates prevent overbooking and repeat release. | `src/repositories/sqlite.js` | `test/oversell.test.js`, `test/refunds.test.js` |
| XSS and CSP | No inline scripts, handlers, or styles; page code renders text via `el()`/`textContent`; responses set a restrictive CSP. | `src/http/securityHeaders.js`, `public/` | `test/checkin.test.js`, `test/html-csp.test.js` |
| SQL injection | Repository statements bind values with `?` placeholders; dynamic update columns are allow-listed. | `src/repositories/sqlite.js` | `test/build-5.test.js` |
| Other security headers | Responses set `nosniff`, `no-referrer`, and `X-Frame-Options: DENY`. | `src/http/securityHeaders.js` | `test/checkin.test.js` |
| Secrets | `.env` is ignored, `.env.example` contains empty secret values, and the server refuses missing, short, or equal secrets. | `.gitignore`, `.env.example`, `src/server.js` | `test/checkin.test.js` |
| CI | Pushes and pull requests run the test suite on Node 22. | `.github/workflows/ci.yml` | Workflow runs `npm test` |

## Known limits

- Anyone can sign up as staff or organizer.
- Logout only deletes the token in the browser.
- Rate limits are in memory, per socket IP, and reset on restart. Anonymous requests from one IP count too, so one noisy client can block scanning from that IP.
- Staff are not assigned to events.
- Payments are mock payments only.
