# Build 3 architecture

## Layers

```mermaid
flowchart TB
  routes[HTTP routes and role guards] --> services[Event, booking, waitlist and auth services]
  services --> rules[Domain rules and refund policy]
  services --> repositories[Repositories]
  repositories --> data[(Data store)]
  maintenance[Maintenance job] --> services
  maintenance --> repositories
  booking[Booking service] --> gateway[Mock payment gateway]
  waitlist[Waitlist service] --> seats[Seat service]
  seats --> repositories
```

- **Routes** may translate HTTP requests and responses; they may not contain business rules or access data directly.
- **Services** may coordinate domain rules and repositories; they may not depend on HTTP details or call routes.
- **Domain rules** may validate and apply business rules; they may not perform I/O or depend on services, repositories, or routes.
- **Repositories** may read and write data; they may not make business decisions or call services, rules, or routes.
- **Data store** holds persisted data; it may not call application layers.

## Data model

```mermaid
erDiagram
  USERS ||--o{ EVENTS : organizes
  USERS ||--o{ BOOKINGS : makes
  USERS ||--o{ EVENT_STAFF : assigned
  EVENTS ||--o{ EVENT_STAFF : has
  EVENTS ||--o{ TICKET_TIERS : offers
  TICKET_TIERS ||--o{ BOOKINGS : reserves

  USERS {
    string id PK
    string name
    string email
    string role
    string password_hash
  }
  EVENTS {
    string id PK
    string organizer_id FK
    string title
    string city
    string venue
    string description
    datetime starts_at
    boolean published
  }
  TICKET_TIERS {
    string id PK
    string event_id FK
    string name
    integer price_cents
    integer capacity
    integer sold
  }
  BOOKINGS {
    string id PK
    string user_id FK
    string tier_id FK
    string reference
    integer quantity
    integer total_cents
    string status
    string payment_id
    datetime created_at
    datetime paid_at
    datetime cancelled_at
    string cancel_reason
    integer refund_cents
    datetime checked_in_at
    string checked_in_by
  }
  EVENT_STAFF {
    string event_id PK, FK
    string staff_user_id PK, FK
  }
  WAITLIST_ENTRIES {
    string id PK
    string event_id FK
    string tier_id FK
    string user_id FK
    integer quantity
    string status
    datetime created_at
    datetime offered_at
    datetime offer_expires_at
  }
  USERS ||--o{ WAITLIST_ENTRIES : joins
  TICKET_TIERS ||--o{ WAITLIST_ENTRIES : queues
```

## Booking life cycle

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> paid
  pending --> cancelled
  paid --> checked_in
  paid --> refunded
  paid --> cancelled
  cancelled --> [*]
  refunded --> [*]
  checked_in --> [*]
```

## Authentication and authorization

Signup hashes passwords with Node's built-in `scrypt`; login verifies the hash
and issues a signed bearer token. HTTP role guards verify the token and load the
current user before protected routes run. Services also enforce ownership for
organizer events and attendee bookings. The role stored in the browser is for
navigation only and is not an authorization check.

## Refunds and waitlists

The booking service applies the refund policy at cancellation and uses
compare-and-set status transitions so concurrent cancellations can release
seats and issue refunds only once. The mock gateway tracks refunds and refuses
refunds greater than the original charge; the charged total is supplied when
an older transaction is refunded after a server restart.

The waitlist service queues entries in creation order. When seats are freed,
the seat service reserves seats for the first entry and creates a timed offer.
An unaccepted offer expires through the same seat-release path and the next
entry is considered. Offers therefore hold seats rather than merely notifying
the attendee.

## Maintenance

The server schedules `runMaintenance` at `MAINTENANCE_INTERVAL_MS`. Each run
expires pending bookings past `BOOKING_HOLD_MINUTES` and offers past
`OFFER_MINUTES`; status transitions ensure seats are released only by the
worker that wins the transition. The interval is unreferenced so it does not
keep the process alive and is cleared when the server closes.
