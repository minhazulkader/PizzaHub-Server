# PizzaHub Server (Express API)

All marketplace business APIs live here. Better Auth is **never** used in this
package — authentication tokens are verified as JWTs via JWKS.

## Links

- Live website: TODO — update after deployment.
- Client repository: https://github.com/minhazulkader/PizzaHub-Client
- Server repository: https://github.com/minhazulkader/PizzaHub-Server

## Features

- JWT authentication middleware (`jose` + remote JWKS) with database-backed
  role authorization and blocked-user enforcement on every protected route.
- Public menu API with backend search, category/location filtering, price
  sorting and pagination over approved items only.
- Full menu lifecycle: vendor create/edit/delete with ownership checks,
  ImgBB image upload, admin moderation (approve/reject/deactivate/delete),
  and server-side enforcement of the Free plan's 3-active-item limit.
- Order system: server-derived customer/vendor/item, duplicate-order and
  future-date validation, atomic one-time vendor accept/reject, customer
  pending-only cancellation, and a persisted status history per order.
- Stripe Premium subscriptions: Checkout Session creation (recurring or
  one-time price detected at runtime), signature-verified webhook handling,
  idempotent transaction recording, and subscription activation/expiry driven
  only by verified Stripe events.
- Role dashboards' statistics endpoints (customer, vendor, admin), user
  management (search/filter/block/unblock), and read-only transaction history.
- Health check endpoint (`GET /api/health`) reporting database connectivity.

## Tech Stack & Packages

Runtime: Node.js, Express 5, TypeScript (ESM, `NodeNext`), MongoDB Node.js
driver, `jose` (JWKS JWT verification), Stripe SDK, Multer (image uploads),
Zod (validation), Helmet + CORS (security), dotenv.

Dependencies (`dependencies` in `package.json`):

- `express`, `cors`, `helmet`
- `mongodb` (official Node.js driver)
- `jose` (JWT verification via JWKS)
- `stripe` (Checkout + webhooks)
- `multer` (multipart image uploads to ImgBB)
- `zod` (request validation), `dotenv` (environment config)

Dev dependencies: `typescript`, `tsx` (dev runner), `eslint` +
`typescript-eslint`, `@types/node`, `@types/express`, `@types/cors`,
`@types/multer`.

## Run

```bash
npm install
cp .env.example .env   # fill MongoDB URI etc.
npm run dev            # tsx watch on PORT (default 5000)
npm run build && npm start
```

## Environment

| Variable | Purpose |
|---|---|
| `PORT`, `NODE_ENV` | Server port/environment |
| `MONGODB_URI`, `MONGODB_DB_NAME` | MongoDB connection (same DB as clients) |
| `CLIENT_URL` | Frontend origin for CORS + Stripe redirects |
| `AUTH_JWKS_URL` | Better Auth JWKS endpoint (`<BETTER_AUTH_URL>/api/auth/jwks`) |
| `AUTH_ISSUER`, `AUTH_AUDIENCE`, `AUTH_JWT_ALGORITHM` | JWT verification (`EdDSA` default) |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID` | Stripe Premium (server-only; checkout returns 503 until set) |
| `IMGBB_API_KEY` | ImgBB uploads (server-only) |

## Auth flow (Challenge: JWT verification)

1. User signs in via Better Auth in `clients`.
2. Frontend calls `GET /api/auth/token` there to mint a 15-minute JWT.
3. Frontend sends `Authorization: Bearer <JWT>` to this API.
4. `src/middleware/authenticate.ts` verifies signature/issuer/audience/expiry
   with `jose` (`createRemoteJWKSet`, created once at module scope, cached),
   extracts `sub`, loads the real user from MongoDB `users`, and rejects
   blocked users (403). Roles always come from the DB document.
5. `authorize("customer" | "vendor" | "admin")` guards role-only routes.

Missing/invalid/expired token → `401`. Authenticated but wrong role/blocked → `403`.

## API overview

Base: `/api`

| Method | Path | Access |
|---|---|---|
| GET | `/health` | public |
| GET | `/users/me` · PATCH `/users/me` | authenticated |
| POST | `/users/set-intended-role` | authenticated (guarded one-time OAuth role intent) |
| GET | `/users/stats/customer` | customer |
| GET | `/users/admin/stats` · GET `/users` · PATCH `/users/:id/block` | admin |
| GET | `/menu?search&category&location&sortBy&sortOrder&page&limit` | public (approved only) |
| GET | `/menu/featured` | public (latest 6 approved) |
| GET | `/menu/stats/vendor` · GET `/menu/mine` | vendor |
| POST | `/menu` (multipart `image`) | vendor → status `pending` |
| PATCH/DELETE | `/menu/:id` | owning vendor |
| GET | `/menu/admin/all` · PATCH `/menu/admin/:id/status` · DELETE `/menu/admin/:id` | admin |
| GET | `/menu/:id` | authenticated (non-approved: owner/admin only) |
| POST | `/orders` | customer (server derives customer/vendor/item) |
| GET | `/orders/mine` · GET `/orders/vendor` · GET `/orders/admin/all` | role-scoped |
| GET | `/orders/:id` | customer/vendor owner or admin |
| PATCH | `/orders/:id/cancel` | owning customer, pending only |
| PATCH | `/orders/:id/decision` `{decision: accepted\|rejected}` | owning vendor, pending only |
| GET | `/subscriptions/plans` | public |
| POST | `/subscriptions/checkout` | vendor → Stripe Checkout URL |
| GET | `/subscriptions/me` | vendor |
| POST | `/subscriptions/webhook` | Stripe (raw-body signature verified) |
| GET | `/transactions/mine` | vendor |
| GET | `/transactions` | admin (read-only) |
| GET | `/events` | SSE stream (Bearer JWT; anonymous receives public menu changes only) |

## Advanced search (Challenge 1)

`GET /api/menu` supports backend filtering/sorting/pagination:
`search` (name/description/category/location, regex-escaped), exact `category`,
`location` substring, `sortBy=price|createdAt`, `sortOrder=asc|desc`,
`page`, `limit` (max 50). Only `status:"approved"` items are ever returned publicly.

## Stripe

Premium activation depends **only** on verified webhook events
(signature checked against the raw body; webhook route is mounted before the
JSON parser). Idempotency: transactions upsert by unique `stripeSessionId`;
subscription state syncs from `checkout.session.completed`,
`customer.subscription.updated/deleted`, `invoice.paid/failed`.
Price type is inspected at runtime (`recurring` → subscription mode,
one-time → payment mode) — no price/Price ID is invented in code.
Local test: `stripe listen --forward-to localhost:5000/api/subscriptions/webhook`,
test card `4242 4242 4242 4242`.

## ImgBB

`POST /menu` accepts multipart `image` (JPG/PNG/WebP/GIF, ≤5MB), uploads it
server-side to ImgBB, and stores the hosted URL on the pending menu item.

## Collections

`users` (Better Auth-managed, plural), `menuItems`, `orders`, `transactions`.
Indexes are ensured at startup (`src/config/database.ts`).

## Deployment

Any Node.js ≥20 host works (e.g. Render, Railway, a VPS):

1. Build: `npm install && npm run build` (compiles TypeScript to `dist/`).
2. Start: `npm start` (`node dist/server.js`). If your host provides a port,
   it is read from `PORT`; otherwise `PORT` defaults to 5000 locally.
   `NODE_ENV=production` in production.
3. Configure **all** environment variables from the table above in the host's
   dashboard (never commit `.env`):
   - `CLIENT_URL` = deployed clients origin (CORS + Stripe redirect URLs)
   - `AUTH_JWKS_URL` = `https://<clients-domain>/api/auth/jwks`
   - `AUTH_ISSUER` = deployed clients origin (must match clients `AUTH_JWT_ISSUER`)
   - `AUTH_AUDIENCE` = same value as clients `AUTH_JWT_AUDIENCE`
   - `AUTH_JWT_ALGORITHM` = `EdDSA`
   - `MONGODB_URI`, `MONGODB_DB_NAME` = MongoDB Atlas (see below; same database as the clients)
   - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID`, `IMGBB_API_KEY` = server-only secrets
4. In the [Stripe Dashboard](https://dashboard.stripe.com/webhooks), add a
   production webhook endpoint pointing at
   `https://<server-domain>/api/subscriptions/webhook` (subscribe to
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
   `checkout.session.expired`, `customer.subscription.updated`,
   `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`)
   and copy its signing secret into `STRIPE_WEBHOOK_SECRET`. Locally,
   `stripe listen --all-snapshot --forward-to localhost:5000/api/subscriptions/webhook`
   does the same thing.
5. Verify after deploy: `GET /api/health` returns
   `{ "success": true, "db": "connected" }`, and `GET /api/menu` returns the
   approved-items payload.

## MongoDB Atlas setup

Both applications must use the **same** Atlas database (Better Auth writes auth
records there; this server reads/writes the business collections).

1. Create a cluster in [MongoDB Atlas](https://cloud.mongodb.com) (free tier is fine).
2. **Database user:** under *Database Access*, create a database user with
   read/write permissions on the application database, and note its password.
3. **Network access:** under *Network Access*, add your current IP for local
   development. For deployed servers, allowlist the platform's egress IPs (or
   `0.0.0.0/0` only if you accept the broader exposure — prefer the narrowest rule that works).
4. **Connection URI:** under *Database → Connect → Drivers*, copy the SRV URI
   and set it as `MONGODB_URI` in both `server/.env` and `clients/.env.local`,
   e.g. `mongodb+srv://<db-user>:<db-password>@<cluster-host>/<db-name>?retryWrites=true&w=majority`.
   Set `MONGODB_DB_NAME` to the same database name in both apps (e.g. `pizzahub`).
   The database and collections are created automatically on first write
   (indexes are ensured at server startup).
5. Keep Atlas credentials only in environment files / hosting dashboards —
   never commit them.
