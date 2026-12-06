# API examples

Start the server with `npm start`. The API listens at `http://localhost:3000`.
Set `AUTH_SECRET` in `.env` for tokens that remain valid after a server
restart. Copy the `token` returned by signup or login into `TOKEN` before
calling protected routes. The signup and login endpoints are public; their
examples still include the Authorization header for consistency.

```bash
TOKEN=''
```

## Sign up and log in

Create an organizer account:

```bash
curl -i -X POST http://localhost:3000/api/auth/signup \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"name":"Event Organizer","email":"organizer@example.test","password":"change-this-password","role":"organizer"}'
```

Copy the returned token to `TOKEN`, or log in to get a new one:

```bash
curl -i -X POST http://localhost:3000/api/auth/login \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"email":"organizer@example.test","password":"change-this-password"}'
```

```bash
TOKEN='paste-organizer-token-here'
```

Get the current user's profile:

```bash
curl -i http://localhost:3000/api/auth/me \
  -H "Authorization: Bearer $TOKEN"
```

## Create and publish an event

```bash
curl -i -X POST http://localhost:3000/api/events \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"title":"Lagos Tech Meetup","city":"Lagos","venue":"Landmark Centre","description":"Lightning talks, live demos, and time to connect with local builders.","startsAt":"2027-03-20T17:00:00Z"}'
```

Set `EVENT_ID` to the returned event id:

```bash
EVENT_ID='paste-event-id-here'
```

Add a tier. `priceCents` is a whole number of cents:

```bash
curl -i -X POST "http://localhost:3000/api/events/$EVENT_ID/tiers" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"name":"General","priceCents":500000,"capacity":100}'
```

Publish or unpublish the event:

```bash
curl -i -X POST "http://localhost:3000/api/events/$EVENT_ID/publish" \
  -H "Authorization: Bearer $TOKEN"
```

```bash
curl -i -X POST "http://localhost:3000/api/events/$EVENT_ID/unpublish" \
  -H "Authorization: Bearer $TOKEN"
```

Update an event you own. Only supplied fields change; the allowed fields are
`title`, `city`, `venue`, `description`, and `startsAt`:

```bash
curl -i -X PATCH "http://localhost:3000/api/events/$EVENT_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"title":"Lagos Tech Meetup: Spring Edition","description":"Lightning talks, live demos, and time to connect with local builders."}'
```

List your events, including drafts:

```bash
curl -i http://localhost:3000/api/my/events \
  -H "Authorization: Bearer $TOKEN"
```

## Browse events

Search, filter and sort published events. Query parameters are optional:
`q`, `city`, `from`, `to`, `maxPriceCents`, `onlyAvailable` and `sort`
(`date`, `price` or `availability`).

```bash
curl -i 'http://localhost:3000/api/events?city=lagos&maxPriceCents=600000&sort=price' \
  -H "Authorization: Bearer $TOKEN"
```

Get one event. Anyone can see a published event; only its organizer can see
its draft:

```bash
curl -i "http://localhost:3000/api/events/$EVENT_ID" \
  -H "Authorization: Bearer $TOKEN"
```

## Book and manage tickets

Sign up as an attendee:

```bash
curl -i -X POST http://localhost:3000/api/auth/signup \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"name":"Event Attendee","email":"attendee@example.test","password":"change-this-password","role":"attendee"}'
```

Or log in to an existing attendee account:

```bash
curl -i -X POST http://localhost:3000/api/auth/login \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"email":"attendee@example.test","password":"change-this-password"}'
```

Set `TOKEN` to the attendee's returned token. Book tickets using a tier id
from the event response:

```bash
TOKEN='paste-attendee-token-here'
TIER_ID='paste-tier-id-here'
curl -i -X POST http://localhost:3000/api/bookings \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d "{\"tierId\":\"$TIER_ID\",\"quantity\":2}"
```

Set `REFERENCE` to the returned booking reference:

```bash
REFERENCE='paste-booking-reference-here'
```

The mock gateway accepts `tok_success` or `tok_declined`; a declined payment
leaves the booking pending so it can be retried:

```bash
curl -i -X POST "http://localhost:3000/api/bookings/$REFERENCE/pay" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"paymentToken":"tok_success"}'
```

Cancel a pending booking:

```bash
curl -i -X POST "http://localhost:3000/api/bookings/$REFERENCE/cancel" \
  -H "Authorization: Bearer $TOKEN"
```

List your bookings:

```bash
curl -i http://localhost:3000/api/bookings \
  -H "Authorization: Bearer $TOKEN"
```

Get one of your bookings:

```bash
curl -i "http://localhost:3000/api/bookings/$REFERENCE" \
  -H "Authorization: Bearer $TOKEN"
```

Preview the cancellation refund before asking the attendee to confirm. A
pending booking has not been charged, so its preview reports a zero refund:

```bash
curl -i "http://localhost:3000/api/bookings/$REFERENCE/refund-preview" \
  -H "Authorization: Bearer $TOKEN"
```

```json
{
  "reference": "GTH-7K4M2Q",
  "status": "paid",
  "amountCents": 100000,
  "percent": 100,
  "refundCents": 100000
}
```

Cancel a booking after reviewing the preview:

```bash
curl -i -X POST "http://localhost:3000/api/bookings/$REFERENCE/cancel" \
  -H "Authorization: Bearer $TOKEN"
```

Join the waitlist when a published tier is sold out. `quantity` is optional and
defaults to one:

```bash
curl -i -X POST http://localhost:3000/api/waitlist \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d "{\"tierId\":\"$TIER_ID\",\"quantity\":2}"
```

```json
{
  "id": "waitlist-entry-id",
  "eventId": "event-id",
  "tierId": "tier-id",
  "userId": "attendee-id",
  "quantity": 2,
  "status": "waiting",
  "createdAt": "2027-01-01T12:00:00.000Z",
  "offeredAt": null,
  "offerExpiresAt": null,
  "position": 1
}
```

List your waitlist entries. Entries can be `waiting`, `offered`, `accepted`, or
`expired`; an active offer includes its expiry time:

```bash
curl -i http://localhost:3000/api/waitlist \
  -H "Authorization: Bearer $TOKEN"
```

```json
{
  "entries": [
    {
      "id": "waitlist-entry-id",
      "eventId": "event-id",
      "tierId": "tier-id",
      "userId": "attendee-id",
      "quantity": 2,
      "status": "offered",
      "createdAt": "2027-01-01T12:00:00.000Z",
      "offeredAt": "2027-01-01T12:10:00.000Z",
      "offerExpiresAt": "2027-01-01T12:25:00.000Z",
      "position": null,
      "tierName": "General",
      "event": {
        "id": "event-id",
        "title": "Lagos Tech Meetup",
        "city": "Lagos",
        "venue": "Landmark Centre",
        "startsAt": "2027-03-20T17:00:00.000Z"
      }
    }
  ]
}
```

Accept an offer before `offerExpiresAt`. The response is a pending booking with
a `holdUntil` time for checkout:

```bash
WAITLIST_ENTRY_ID='paste-waitlist-entry-id-here'
curl -i -X POST "http://localhost:3000/api/waitlist/$WAITLIST_ENTRY_ID/accept" \
  -H "Authorization: Bearer $TOKEN"
```

```json
{
  "reference": "GTH-7K4M2Q",
  "status": "pending",
  "quantity": 2,
  "totalCents": 100000,
  "holdUntil": "2027-01-01T12:35:00.000Z"
}
```

Check server health:

```bash
curl -i http://localhost:3000/health \
  -H "Authorization: Bearer $TOKEN"
```

## Assign event staff and check in

Organizers can list, assign, and remove staff for events they own:

```bash
curl -i "http://localhost:3000/api/events/$EVENT_ID/staff" \
  -H "Authorization: Bearer $TOKEN"
```

```bash
curl -i -X POST "http://localhost:3000/api/events/$EVENT_ID/staff" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"email":"staff@example.test"}'
```

```bash
curl -i -X DELETE "http://localhost:3000/api/events/$EVENT_ID/staff/staff%40example.test" \
  -H "Authorization: Bearer $TOKEN"
```

Staff can list their assigned events. Set `TOKEN` to a staff account token:

```bash
curl -i http://localhost:3000/api/my/assigned-events \
  -H "Authorization: Bearer $TOKEN"
```

Check in a ticket with its signed ticket code and event id:

```bash
curl -i -X POST http://localhost:3000/api/checkin \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"eventId":"paste-event-id-here","code":"paste-ticket-code-here"}'
```

API errors use the shape `{"error":{"code":"...","message":"..."}}`.
