# AI log
## Build 1

### Prompt 1: Build 1 prompt (docs/build-1.md)
- **What I asked:** The Build 1 prompt, with README.md and docs/build-1.md attached (GitHub Copilot in VS Code).
- **What came back:** errors.js, ids.js, waitlistQueue.js, inventory.js, demo.js, benchmark-lookup.js and demo/benchmark scripts. Demo and benchmark ran (Map.get 0.137 ms vs Array.find 1981 ms over 100,000 bookings).
- **What was wrong (or "nothing"):** It said no rules were unclear, but it chose things the prompt didn't specify: object inputs, a new WAITLIST_NOT_NEEDED error code and a "confirmed" booking status. The benchmark only looks up the last booking (worst case for Array.find), so the gap is exaggerated. The waitlist only peeks; nobody is offered the freed seats yet.

## Build 2

### Prompt 1: Build 2 prompt (docs/build-2.md)
- **What I asked:** The Build 2 prompt with README.md, user-stories.md, build-2.md and src/domain/ attached.
- **What came back:** sorting.js (merge sort), eventSearch.js, publishEvent/unpublishEvent/listEventSummaries, 25 tests. npm test passed.
- **What was wrong (or "nothing"):** It stopped to ask about S04 because the criteria were still a placeholder, so I wrote them. Its first edit to build-2.md failed and one test was set up wrong (it ran after the tier sold out); it fixed both. It let draft events be booked, which breaks S06, so I asked for a fix.

## Build 3

### Prompt 1: Build 3 prompt (docs/build-3.md)
- **What I asked:** The Build 3 prompt with README.md, user-stories.md, build-3.md and src/domain/ attached.
- **What came back:** bookingStateMachine.js, src/http/router.js and app.js, config.js, server.js, public/index.html, build-3.test.js and a start script. 32 tests passed and /health answered on a real port.
- **What was wrong (or "nothing"):** It did not write docs/architecture.md because a copy from the course repo was already there, so the diagrams are the course's, not generated or written by me. That file's data model describes the planned design (status, starts_at, users), not the current code (published, date). Two of its patches failed first time (file already existed, package.json lines changed) before it retried. The state machine is not used by cancelBooking yet.

## Build 4: Working REST API (in memory)

**Tool:** GitHub Copilot (VS Code)

**What I asked for:** The Build 4 prompt from docs/build-4.md, plus an extra line asking it to rewrite docs/api-examples.md, because that file described Build 5 (database) instead of the in-memory API.

**What it produced:** An in-memory repository, eventService and bookingService, a mock payment gateway (tok_success / tok_declined), API routes in src/http/routes.js, and API tests. Bookings belong to the x-user-id caller, and anyone else gets FORBIDDEN. Pay and cancel go through the booking state machine.

**What it got wrong:**
- Two pay requests sent at the same moment both succeeded and charged the card twice, which breaks S07 ("charged only once"). Both requests passed the status check before either one marked the booking paid. Its tests only covered paying twice one after the other, so they missed this.
- It left out the unpublish endpoint, so S04 could not be done through the API.

**How I fixed it:** I asked it to mark a booking as "payment in progress" before charging, reject a second request with INVALID_TRANSITION, and clear the mark on decline so the attendee can retry. I also asked for POST /api/events/:id/unpublish (organizer only), with tests and a curl example. Added a Promise.all test that checks for exactly one success and one charge. 37 tests passing.

**What I learned:** A check followed by an await is a race window. Tests that run steps one after another won't catch it, so concurrency needs its own test that fires requests at the same time. The same problem comes back with the last seat in Build 5.

## Build 5: SQLite and the overselling fix

**Tool:** GitHub Copilot (VS Code)

**What I asked for:** Prompt 1 (move to node:sqlite with constraints, a repository with the same methods as memory.js, a seed script, and an oversell demo without fixing anything) and Prompt 2 (fix it in the database with one atomic UPDATE and add a test). I also asked it to keep the database file out of git.

**What it produced:** schema.sql with PRIMARY KEY, FOREIGN KEY, UNIQUE and CHECK (sold >= 0 AND sold <= capacity); a SQLite repository using ? placeholders everywhere; seed and oversell scripts; reserveSeats using UPDATE ... SET sold = sold + ? WHERE ... AND sold + ? <= capacity and checking result.changes; test/oversell.test.js; and a restart test showing the data survives.

**Results:** Before the fix, 50 of 50 bookings succeeded but only 1 seat was recorded as sold. After the fix, 1 succeeded, 49 got SOLD_OUT, and 1 seat was sold. With the fix removed, the oversell test fails (50 bookings instead of 1).

**What it got wrong:**
- It said the CHECK constraint kept sold at 1 before the fix. It was really a lost update: all 50 requests read sold = 0 and each wrote sold = 1, so 49 sales were overwritten without any error. The CHECK never fired.
- node:sqlite is synchronous, so it added a setImmediate delay in findTier to make the race happen. I kept it because real async drivers have the same gap between reading and writing, and the test needs it to fail when the fix is removed, but the delay is artificial.
- The SOLD_OUT message for the losing requests used the stale count ("Only 1 ticket(s) remain"). I had it re-read the tier for the message.
- It went straight through Prompt 2 without stopping after Prompt 1, so I checked the "before" numbers in its report.

**What I learned:** Reading a value, then saving a new value calculated in JavaScript, loses updates under concurrency. The condition and the change have to happen in one SQL statement, and the number of changed rows tells you who won. A lock variable only works inside one process, and checking twice still leaves a gap.

## Build 6: Frontend on mock data

**Tool:** GitHub Copilot (VS Code, agent mode)

**What I asked for:** Implement the Build 6 browser frontend using only `public/`, `test/`, and this log, with a mock API boundary, accessible event browsing and checkout, a ten-minute hold countdown, and token-only mock payments.

**What it produced:** A responsive event discovery page and event detail/checkout page, mock events/API, shared UI formatting and DOM helpers, and focused Node tests. `npm test`: 46 passing, 0 failing.

**What it got wrong:** Its first `npm test` run failed, and its follow-up syntax/search checks also errored, so it had to fix its own code and re-run before the suite was green (46 passing). I then confirmed the declined-card retry and the successful payment in the browser myself.

**What I checked:** Prices are formatted from integer cents, event search and booking validation work, sold-out tiers cannot be selected, a declined card leaves the booking pending, card numbers are mapped to mock tokens locally, and page scripts do not call `fetch()` or use `innerHTML`.

**What I changed:** Replaced the Build 3 placeholder homepage; added the event page, CSS, ES modules, and tests. No server source files were changed.

**What I learned:** Keeping all data access behind `api.js` lets a frontend switch from mock data to the real API without changing its page scripts. A payment form can demonstrate success and decline paths without sending a card number to a server.


## Build 7: Login, roles and a connected app

**Tool:** GitHub Copilot (VS Code, agent mode), two prompts: 7A backend, 7B frontend.

**What I asked for:** 7A: scrypt password hashes, expiring HS256 bearer tokens, real users instead of the x-user-id header, role and ownership guards, GET /api/events/:id and GET /api/bookings, a password_hash migration, 2027 seed data and auth tests. 7B: the website switched from mock data to the real API, with login/sign-up, My tickets and My events pages, keeping the Build 6 rules (no fetch in pages, no innerHTML, no inline scripts or styles).

**What it produced:** password.js, token.js, guards.js, authService.js, session.js, nav.js, api.js (real) with the Build 6 mock kept as mockApi.js, login/tickets/organizer pages, and tests. `npm test`: 56 passing, 0 failing.

**What it got wrong:**
- Its patch edits to test/build-4.test.js failed twice because it assumed lines that weren't in my file; it had to re-read the file and fall back to a scripted find-and-replace.
- In its own browser check, normal clicks on buttons timed out ("element not stable"), so it force-clicked and submitted forms through code. I re-tested the whole flow by hand with a real mouse: It worked.

**What I checked:** Signup stores only a salted scrypt hash; wrong password and unknown email give identical 401s; edited, expired, wrong-secret and alg "none" tokens are rejected; an attendee can't create events (403); another organizer can't edit my event (403); another attendee can't read my booking (403); drafts are 404 to everyone but the owner; full organizer-to-attendee flow including a declined card then a paid one.

**What I changed:** Removed x-user-id and fake users from ensureUser; .env holds AUTH_SECRET and is git-ignored; seed users get their password from SEED_PASSWORD or a random one printed once.

**What I learned:** Authentication says who you are; roles and ownership decide what you may do, and the server checks both on every request. The role in localStorage only decides what the page shows.

## Build 8: Refunds, waitlist, expiry, real test suite

**Tool:** GitHub Copilot (VS Code, agent mode)

**What I asked for:** Prompt 8A (a fake-able clock, a pure refund policy with boundaries in the better tier, mock refunds, compare-and-set cancels so seats are released once, unpaid bookings expiring after 10 minutes, a maintenance job, boundary tests). Prompt 8B (a waitlist table, offers that hold seats for 15 minutes and pass to the next person, NOT_SOLD_OUT / ALREADY_ON_WAITLIST / OFFER_EXPIRED). Prompt 8C (refund amount before confirming, Join waitlist, offer countdown with Accept).

**What it produced:** src/lib/clock.js, src/domain/refundPolicy.js, src/services/seatService.js, src/services/waitlistService.js, src/jobs/maintenance.js, booking column migrations, the waitlist_entries table with a unique index on active entries, refund/refundPolicy/waitlist/maintenance tests, and the waitlist and refund screens. npm test: 84 passing.

**What it got wrong:**
- Its first "cancel after the event started" test moved the fake clock forward a full day, which also expired the test login token, so the test failed for the wrong reason. It changed the test event to start two minutes later and moved the clock just past that.
- npm test failed during 8B; it had to run test/memory-repository.test.js on its own to find and fix the problem.
- npm test failed again during 8C after its first frontend edits, before it got back to green.
- Its browser check of the refund confirm box failed ("Action was interrupted by a dialog"), but its summary still said the refund amount was verified. I checked it myself in the browser.
- It wrote its own entries in docs/ai-log.md without being asked, split across two sections and missing the frontend, so I replaced them with this one.
- In 8C it changed backend code (holdUntil on listed bookings, zero refund preview for pending bookings) even though the prompt was frontend only. The changes were needed, but I read them before accepting.
- The Build 7 tampered-token test failed about 1 run in 16, because setting the last character to 'A' sometimes changed nothing. I caught it on the third repeat run and changed the test to edit the first signature character instead.

**How I fixed it:** Copilot fixed the failing tests and I re-ran npm test three times. I did the refund confirm, waitlist, offer and expiry checks by hand with short timers (BOOKING_HOLD_MINUTES=2, OFFER_MINUTES=2).

**What I learned:** Boundaries need their own tests (exactly 7 days, 6 days 23 hours). "Release exactly once" comes from winning a compare-and-set on the status first and only then giving the seats back. A controllable clock turns a 10-minute wait into one line of test code, but moving it also moves everything else that depends on time, like login tokens. And an AI saying "verified" is not the same as the check passing: read the log.

## Build 8 fixes: bugs found in a full review

**Tool:** GitHub Copilot (VS Code, agent mode)

**What I asked for:** Fixes for bugs found when I reviewed Builds 1-8: refunds failing after a server restart (the mock gateway forgot charges), a waitlist join racing a cancel and leaving a free seat while someone stayed "waiting", old databases never backfilling created_at, npm run demo and npm run oversell crashing, refund-preview recalculating refunds for already refunded bookings, the wrong error when a cancel wins against a payment, and no SQLite test proving the compare-and-set.

**What it produced:** Restart-safe refunds (chargedCents), an offerToWaitlist call after joining, a created_at backfill, working demo scripts, a fixed refund preview and pay error, test/sqlite-cas.test.js plus race tests, error logging on 500s, engines in package.json, and README and architecture updates. npm test: 90 passing.

**What it got wrong:**
- Its first run of the targeted refund, waitlist, maintenance and CAS tests failed, and it had to fix the new waitlist test before they passed.
- The bugs themselves came from earlier AI-written code: the Build 8 tests all passed, yet the "three concurrent cancels" test still passed with the SQLite compare-and-set deleted, so it never proved what it claimed.
- Copilot removed "main": "index.js" from package.json without being asked. The file never existed, so it was harmless, but it wasn't logged at first.
- The concurrent-cancellation test in test/refunds.test.js still passed with the CAS guard removed, because it yielded before reading the booking. I changed it to read first, then yield, and confirmed it fails without the guard.

**How I fixed it:** Copilot fixed the failing test. I had it remove the SQLite status guards on purpose to show the new CAS test fails ([true, true] instead of [true, false]), then put them back. I ran npm test 20 times in a row and both demo scripts.

**What I learned:** A passing test only matters if it fails when the code is broken: delete the important line and check that something goes red. Races hide in the gap between reading a value and acting on it.

## Build 9: QR check-in, CI, security, demo-ready

**Tool:** GitHub Copilot (VS Code, agent mode)

**What I asked for:** Prompt 9A (HMAC-SHA256 ticket codes with their own TICKET_SECRET and only the reference and issue time inside, staff-only POST /api/checkin decided by one atomic UPDATE ... WHERE status = 'paid', duplicate / cancelled / wrong-event / forged rejections, CSP and other security headers, rate limits on login and check-in, tests including ten simultaneous scans). Then a second prompt for the rest: QR codes on My tickets using the vendored qr.js, a finished check-in page, the GitHub Actions workflow, .env.example, docs/security-checklist.md, the README section and a test that scans the pages for CSP-unsafe code.

**What it produced:** src/lib/ticketToken.js, src/services/checkinService.js, src/http/securityHeaders.js, src/lib/rateLimit.js, public/checkin.html, public/js/pages/checkin.js, QR and Copy code on public/js/pages/tickets.js, .github/workflows/ci.yml, docs/security-checklist.md, test/checkin.test.js and test/html-csp.test.js. npm test: 101 passing, 10 repeat runs all green.

**What it got wrong:**
- I told it to do the backend (9A) and STOP. It also built a check-in page, the QR display, nav and api changes and .env.example without being asked.
- That unasked frontend was only half done: the event was a typed ID instead of a dropdown, there was no clear Admit / Do not admit result, the first-used time was a raw ISO string, the box didn't clear after a scan, there was no Copy code button, checked-in tickets showed the raw text "checked_in", and staff weren't sent to the check-in page after logging in.
- The backend itself was right first time: one atomic UPDATE for check-in, timingSafeEqual with a length check, no name or email in the ticket code, separate secrets with no defaults, and no trust in X-Forwarded-For.

**How I fixed it:** I pushed 9A as its own commit and had the branch reviewed against the spec before going on. Then I wrote a smaller second prompt that fixed only the gaps, told Copilot not to rebuild existing files, and added CI, the security checklist, the README section and a test that fails if any page uses inline scripts, on...= handlers, style="" or innerHTML.

**Demo story ("the AI got this wrong"):** In Build 9 I told Copilot to build only the backend and stop. It also built half a frontend, with a check-in page where staff had to type a raw event ID and no clear Admit or Do not admit. I caught it by reviewing the branch against the spec before running the next prompt, and gave it a narrow prompt that fixed only those gaps instead of letting it rebuild everything.

**What I learned:** A signature proves a code came from us. Only the database can say whether it has been used, and only one atomic UPDATE makes "exactly one admitted" true. Secrets live in .env, never in Git, CI catches breakage before a merge, and "STOP" in a prompt isn't a guarantee, so review before the next step.

## Browser-test bug fixes (6 December 2026)

**Tool:** GitHub Copilot (VS Code, agent mode)

**What I asked for:** Fix 12 issues from a manual browser test: make sign-up roles safe with organizer ownership checks; assign staff to events through an event_staff table; show a permission message to logged-in users with the wrong role; report when no check-in event is selected; label the selector "Event"; hide Join waitlist from ticket holders; show accepted-and-paid entries as "Booked"; pluralize seat and ticket counts; show "Admits N people"; replace confirm() with an accessible cancellation dialog; link successful payments to "View my tickets"; and fix the favicon 404.

**What it produced:** Event/staff assignment storage and repository methods, organizer assignment routes and controls, assignment-aware check-in authorization and event lists, the requested browser-page updates, and tests for ownership, check-in permissions, seeding, and CSP-safe markup.

**What I decided:** I changed the sign-up plan from attendee-only to keeping all three roles. Organizer access is limited to events they own, and staff access depends on an organizer assigning them to an event.

**What it got wrong:** The first signup-role approach would have removed organizer and staff signup instead of retaining all three roles with ownership and assignment checks.

**What I changed:** Kept attendee, organizer, and staff signup available; restricted organizer event management to owners and added explicit staff-to-event assignment.

**What I verified:** `npm test`: 105 passing, 0 failing. `git diff --check` was clean. In the browser, an unassigned staff signup showed the assignment message; an organizer created an event and assigned staff; and the check-in page displayed the organizer's event.

## Afro-Modern Vibrant frontend redesign (6 December 2026)

**Tool:** GitHub Copilot (VS Code, agent mode)

**What I asked for:** Restyle every page to match the supplied Afro-Modern Vibrant reference, including the green/gold/cream palette, Kente and diamond patterns, responsive layouts, ticket and check-in states, and event photography served from ImageKit with local fallbacks. Keep the existing page hooks and strict CSP, change only the CSP image source, and add this redesign to the AI log.

**What it produced:** Replaced the shared stylesheet; restyled the home, event, tickets, check-in, organizer, and login experiences; added responsive navigation, date filtering, event-image selection/fallbacks, and a photo-credits section. The organizer event and staff views now use styled tables, and ticket/check-in panels have the requested visual states.

**What it got wrong:** The initial pass still needed visual corrections to the logged-in navigation, payment-success placement, hero image loading, mobile photo credits, and the mockup-specific search and showcase sections.

**What I changed:** Follow-up polish corrected those components while retaining the existing page hooks and CSP restrictions.

**What I verified:** `npm test`: 108 passing, 0 failing. `git diff --check` was clean. Browser checks at 360px, 768px, and 1280px showed one, two, and four event columns; the mobile menu opened; event details rendered their ticket tier; and local image fallbacks loaded after ImageKit returned 404s. No CSP refusal errors were observed.

**CSP change:** Added `https://ik.imagekit.io` only to `img-src` in `src/http/securityHeaders.js` and updated its exact assertion in `test/checkin.test.js`. All other CSP directives remain unchanged.

## Unique seed-event photos (6 December 2026)

**Tool:** GitHub Copilot (VS Code, agent mode)

**What I asked for:** Give each of the 11 seeded events its own photo, provide descriptive alt text and photo credits for the four new images, and verify title mapping without breaking keyword fallbacks.

**What it produced:** Added exact-title photo overrides for all seed events, descriptive alt text for the four unique images, four photo-credit rows, and regression tests for distinct mappings and organizer-event keyword fallback.

**What it got wrong:** Keyword matching alone did not guarantee a distinct image for every seeded event.

**What I changed:** Added exact seed-title mappings while preserving keyword fallback for organizer-created events, then added alt text, credits, and regression tests for those cases.

**What I verified:** `npm test`: 132 passing, 0 failing. `git diff --check` and JavaScript syntax checks passed.

## Checkout and photo-credit fixes (6 December 2026)

**Tool:** GitHub Copilot (VS Code, agent mode)

**What I asked for:** Correct the post-payment checkout copy and lingering toast, keep an empty saved-card list hidden, and open the Photo Credits disclosure when its hash is loaded or changed to.

**What it produced:** Updated the success panel copy and countdown cleanup, added a toast-dismiss helper, hid the empty saved-card panel, and added hash-aware opening and scrolling for the photo credits disclosure.

**What it got wrong:** Successful checkout left hold wording and a hold toast visible; the saved-card panel also opened while empty, and a Photo Credits hash did not open its disclosure.

**What I changed:** Replaced the hold copy after payment, cleared the toast, kept empty saved cards hidden, and opened and scrolled the credits disclosure on load or hash changes.

**What I verified:** `npm test`: 132 passing, 0 failing. JavaScript syntax checks and `git diff --check` passed.

## Afro-Modern polish pass (6 December 2026)

**Tool:** GitHub Copilot (VS Code, agent mode)

**What I asked for:** Fix the nullable nav link, keep payment success visible, remove the local hero image layer, delete unused `eventArtClass`, make photo credits readable on mobile, bring the search bar and hero pattern closer to the mockup, and add decorative ticket and check-in showcases.

**What it produced:** Updated the nav rendering, moved payment success outside the form, refined the responsive search and photo-credit layouts, adjusted the hero, and added the two accessible showcases. Added a regression assertion for the payment panel placement.

**What it got wrong:** The first pass missed some mockup details: the floating search bar, visible-but-subtle hero pattern, and the two ticket/check-in showcase sections.

**What I changed:** Reworked the search layout and pattern opacity, added the decorative showcases using the real page styles, and fixed the reported nav, payment, image-loading, and mobile-credits issues.

**What I verified:** `npm test` and `git diff --check` passed. Browser checks at 360px, 768px, and 1280px confirmed the event grid changes from one to two to four columns without horizontal overflow; payment success is outside the form, and a logged-in nav renders without `"null"`.

## GatherPay checkout and event content (6 December 2026)

**Tool:** GitHub Copilot (VS Code, agent mode)

**What I asked for:** Make the simulated payment experience read as GatherPay, separate sign-in and sign-up, provide fuller event descriptions, and seed 11 events with their own photos while retaining token-only demo-card handling.

**What it produced:** A GatherPay-branded checkout with optional saved test-card tokens, separate login and signup pages, populated event descriptions, and 11 detailed seed events with unique photo mappings and credits.

**What it got wrong:** The initial checkout layout looked stretched on desktop, and the ticket copy action clipped; event details and seeded content also needed further completion.

**What I changed:** Constrained the card layout, fixed the ticket action sizing, populated event descriptions, and completed the 11-event seed and image-credit set.

**What I verified:** The event-image and saved-demo-card regression tests passed as part of the 132-test suite; earlier browser checks also confirmed responsive layouts and image fallbacks.

## Pre-submission audit fixes (6 December 2026)

**Tool:** GitHub Copilot (VS Code, agent mode)

**What I asked for:** Add owner-only event editing; prevent past-event creation, updates, booking, payment, and waitlist actions; enforce text and capacity limits; handle expired sessions; improve text contrast and wrapping; correct payment-card imports; and synchronize setup, API, architecture, security, and AI-log documentation.

**What it produced:** A validated `PATCH /api/events/:id` flow with SQLite and memory repository updates, event-start checks across public listing and booking/waitlist services, the requested length limits and form attributes, session-expiry notification and login prompts, text wrapping and contrast updates, import corrections, and the documentation changes.

**What it got wrong:** The pre-audit implementation had no event-edit endpoint or service-level protection against started events, and it did not consistently cap user-provided text or handle expired sessions on protected pages.

**What I changed:** Added owner and role checks, deterministic clock-based tests for past-event cases, field and tier boundary tests, fake-401 coverage, visual-rule assertions, safe optional seed-password handling, and updated the README, API examples, architecture, security checklist, and AI log.

**What I verified:** `npm test`: 132 passing, 0 failing. `git diff --check` was clean. The CSP and package dependencies were unchanged.

## Desktop layout pass (6 December 2026)

**Tool:** Cursor Grok 4.7

**What I asked for:** Finish the interrupted pre-submission fixes, then make the site responsive on a desktop view.

**What it produced:** The audit fixes were already on the branch and the suite was already green. This pass added desktop breakpoints so a wide screen, a 1280px laptop, and a narrower window each get a layout that fits: four, three, then two event columns, a search bar whose columns can shrink, a nav name that ellipsizes, and ticket and tier forms that stack before they collide.

**What it got wrong:** The first draft hid the header note on every 1280px screen even though the logged-in nav still fit beside it.

**What I changed:** Kept the header note on laptop desktops, left the three-column event grid at 1280px, and stacked the ticket rail and tier form only from 980px down.

**What I verified:** `npm test`: 132 passing, 0 failing. Browser checks showed no horizontal overflow at 1920, 1440, 1280, and 1024, with four, four, three, and two event columns. The event page stays two columns at 1440, and a rejected session on the organizer page shows the existing login section.

## Wrap, contrast, and cancel-edit follow-up (7 December 2026)

**Tool:** Cursor Grok 4.7

**What I asked for:** Wrap long unbroken city and venue text, darken gold used as text on cream and white, add a way to leave event edit mode, and make the documented test count match the suite.

**What it produced:** `overflow-wrap: anywhere` on the event venue, hero meta, and organizer card heading, a `#7A5A00` text gold for light backgrounds, a Cancel edit button that restores the create form, and README plus AI-log counts set to 132.

**What it got wrong:** Putting `overflow-wrap` on the organizer title was not enough. The heading sits in a flex row, so a 75-character city still widened the page until that text column was allowed to shrink.

**What I changed:** Gave the organizer heading text `min-width: 0`, kept bright gold on the hero, footer, brand mark, and checkout countdown, and used the darker gold for light-background accents and the ticket hold countdown.

**What I verified:** `npm test`: 132 passing, 0 failing. In the browser, a 75-character unbroken city and venue produced no horizontal scroll at 390px and 1440px on the event page and the organizer page. Cancel edit restored the create form.
