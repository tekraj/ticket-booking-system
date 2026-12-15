# Dhoomdhaam — System Requirements

> What Dhoomdhaam must do, and how well. How the architecture meets each requirement is in the [README](../../README.md#2-how-the-architecture-meets-the-requirements).

**Source:** `Take Home Assignment.pdf` in this repository. Items marked **Dhoomdhaam** are targets we added to make the design concrete.

---

## 1. Scope

**Goal (Assignment).** An end-to-end concert ticket booking app, with a React + TypeScript frontend and a Node.js (TypeScript) backend, that prevents double-booking, supports a globally distributed user base, and presents a clean, functional UI. The assignment is intentionally open-ended, to show the technical design decisions made.

**Implemented local slice.** Event catalog with event-specific tier prices, interactive seat selection, live availability, Redis-backed holds and expiry, checkout with simulated payment approval/decline, a prototype name-only fan sign-in, and an admin event-creation UI. Signing in records the fan in `users` without login credentials. Admin access uses static environment credentials.

**Designed, not implemented.** High availability and the multi-region, multi-AZ deployment on AWS: proposed and described in the README, as the assignment asks, but not built in the take-home.

**Not implemented in the local slice.** Waiting rooms, "my bookings", verified fan accounts (password sign-up and sign-in through identity-service), real payment providers, payment timeouts/webhooks, refunds, resale and multi-currency.

---

## 2. Functional Requirements

| Requirement | Detail | Source |
|---|---|---|
| **Catalog and tiers** | VIP $100, Front Row $50 and GA $10 are editable event-creation defaults; each event's saved tier prices are authoritative | Assignment defaults; Dhoomdhaam |
| **Availability** | A UI to view all available tickets (required) and quantities per tier (optional) | Assignment |
| **Booking** | A UI and an API to book 1+ tickets per tier, several tiers in one booking | Assignment |
| **No double-booking** *(critical)* | Two users must never book the same ticket, even at the same instant and from different countries; and one user must never book the same ticket twice, even with double clicks, retries or refreshes. Shown under race conditions, explained in the README and commented in the code | Assignment; single-user case Dhoomdhaam |
| **Global users** | Users are globally distributed and may book from any country; a single display currency, USD | Assignment |
| **User interface** | Clean and functional; it does not have to be fancy | Assignment |
| **Fan sign-in and admin access** | Fans have one global account (unique e-mail and phone) and sign in to book; the local prototype signs a fan in by name alone, without verification. Admin login uses static environment credentials and no database lookup in the prototype | Dhoomdhaam |
| **Live availability** | Holds, releases and sales appear on every watching screen within a second | Dhoomdhaam |
| **Fair on-sales** | Real fans beat bots and refresh-spammers when a hot show opens | Dhoomdhaam |

**Business rules (Dhoomdhaam)**
- A hold keeps its tickets for 10 minutes; unpaid tickets then return to sale.
- If a payment is still processing when a hold's time runs out, the hold is extended by 5 minutes, at most twice (20 minutes in all); a payment still unresolved after that is cancelled and its tickets return to sale.
- At most 8 tickets per user per event, and one active hold per user per event.
- Up to 3 payment attempts per hold; after the third failure the tickets return to sale and the user starts again.
- Every hold, sale and release appears on all screens watching the event.

---

## 3. Non-Functional Requirements

The assignment asks for the availability, scale and performance targets to be **discussed in the README**, not implemented.

| Requirement | Target | Source |
|---|---|---|
| **Availability** | 99.99% design intent (≈ 4 minutes of downtime a month); HA and multi-region are described, not implemented | Assignment |
| **Scale** | ~1,000,000 daily active users; ~50,000 concurrent users at peak (tested at 100,000) | Assignment; test margin Dhoomdhaam |
| **Booking latency** | p95 < 500 ms for a booking request | Assignment |
| **Latency per action** (p95, from any continent) | Reserve < 400 ms · Pay < 500 ms · Browse < 100 ms · Live update on screen < 1 s | Dhoomdhaam |
| **Consistency** | Strong for sales; displayed availability typically under a second behind | Dhoomdhaam |
| **Durability** | No confirmed sale lost if a server, an Availability Zone or a whole region fails: a sale is confirmed only once it is stored in two regions. A hold not yet paid for survives a region failover, except one taken in the last second before the failure; its user picks seats again | Dhoomdhaam |
| **Recovery** | A server, AZ or service failure recovers automatically inside its region in under a minute. A region failure moves its events to the nearest region where Dhoomdhaam already runs, which takes bookings within about 6 minutes, while browsing continues; no region is kept only as a standby | Dhoomdhaam |
| **Retention** | Bookings and payments 7 years; idempotency keys 24 h; logs 30 days | Dhoomdhaam |

---

## 4. Constraints

| Constraint | Source |
|---|---|
| React + TypeScript frontend; Node.js + TypeScript or Go backend | Assignment |
| Any transactional store (PostgreSQL is fine); in-memory stores only if locking and idempotency stay correct | Assignment |
| Payments are simulated (success or failure); no real payment provider is integrated | Assignment |
| The local prototype signs fans in by name only, without verification, and admin uses static environment credentials | Dhoomdhaam |
| Proposed production platform: AWS with Amazon EKS, several regions, three Availability Zones per region | Dhoomdhaam |

---

## 5. Expected Load

- **Read-heavy:** hundreds of page views for every booking.
- **Request rate:** about 10,000 requests/s at peak, rising to about 20,000/s during a flash on-sale.
- **Contention:** for a hot show, tens of thousands of fans, from many countries, compete for a few thousand tickets within seconds.
- **Live connections:** one open connection per watching device, about 50,000 at peak.

---

## 6. Assignment Deliverables

- Due 5 days after the assignment is received.
- Code on GitHub with a clear commit history.
- A top-level README with run steps and a summary of trade-offs and decisions.
- Double-booking prevention under race conditions (critical): explained in the README and commented in the code.
- Availability, scale and latency: discussed in the README for when the system scales; HA and multi-region are not implemented.
- Testing is up to us; comprehensive testing is a bonus, not required.

---

## 7. Evaluation Criteria

From the assignment: code clarity, correctness, trade-off thinking, availability and reliability (described for when the system scales), user experience, and documentation.
