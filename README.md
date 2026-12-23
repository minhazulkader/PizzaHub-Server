# PizzaHub Server (Express API)

All marketplace business APIs live here. Better Auth is **never** used in this
package — authentication tokens are verified as JWTs via JWKS.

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
