# Technical (example)

**Stack:** TypeScript, one full-stack web app, managed Postgres with sign-in, hosted checkout, SMS provider. Rejected: native app (install friction), microservices (one developer, one salon).

**Domain:** Service, Slot, Booking, Customer, Dog, Deposit. Booking: held → confirmed → completed | cancelled | no-show; held → expired.
**Rule location:** booking rules in a module with no framework or database imports.
**No double booking:** a database exclusion constraint on the time range for held and confirmed bookings, not only an app check.

**Data:** Customer(name, mobile*), Dog(name), Booking(start, end, state, price), Deposit(provider id, amount in pence, state), MessageLog(event id, state). *personal. Delete or anonymise 24 months after last visit; keep payment records as tax law requires.

**Interfaces:** list free slots (public); create hold (public, rate limited); payment webhook (signature checked); manage booking (secret link, single booking); diary and customer actions (owner only). Error shape: {code, message, requestId}.

**Threats:** guessing booking links (long random tokens, store hashed); price tampering (server price); webhook forgery (signature); slot hoarding (rate limit, hold expiry); log leakage (no personal data in logs).

**Time:** store UTC, show salon zone, test clock-change days.
**Reliability:** idempotency keys on payments and messages; 3 retries with backoff; failed messages listed on Today.
**Delivery:** preview per change, one production; rollback by redeploying the previous build; forward-only migrations.
**Operations:** error alerts emailed to Sam and the builder; daily backups; restore drill before launch.
**AI:** none in the product.
