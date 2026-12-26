# PizzaHub — Server

The backend API for PizzaHub, a pizza ordering platform built with Express.js, TypeScript, and MongoDB. It handles authentication, menu management, orders, vendor subscriptions, and administrative operations.

**Live API:** https://pizzahub-server-h48y.onrender.com

**Health Check:** https://pizzahub-server-h48y.onrender.com/api/health

## Features

- **Authentication:** JWT verification using Better Auth JWKS.
- **Role-Based Authorization:** Separate permissions for customers, vendors, and administrators.
- **Menu Management:** Create, update, delete, and moderate menu items with ownership validation.
- **Image Upload:** Upload menu images through ImgBB.
- **Advanced Search:** Search, category and location filtering, price sorting, and pagination.
- **Order Management:** Create orders, prevent duplicate submissions, and manage order decisions and cancellations.
- **Order History:** Track order status changes with persistent status history.
- **Vendor Premium:** Secure $70 USD one-time Premium payment through Stripe Checkout.
- **Admin Operations:** Manage users, moderate menu items, and view transactions.
- **Live Updates:** Server-Sent Events (SSE) for application updates.

## Tech Stack

| Category | Technologies |
|---|---|
| Runtime | Node.js |
| Framework | Express.js 5 |
| Language | TypeScript |
| Database | MongoDB |
| Authentication | Better Auth JWT, JOSE, JWKS |
| Payments | Stripe |
| Image Hosting | ImgBB |
| Validation | Zod |
| Security | Helmet, CORS |
| File Upload | Multer |

## Getting Started

### Prerequisites

- Node.js 20 or later
- npm
- MongoDB database
- Stripe account
- ImgBB API key

### Installation

```bash
git clone https://github.com/minhazulkader/PizzaHub-Server.git
cd PizzaHub-Server
npm install
```

Create a `.env` file in the project root using `.env.example` as a reference.

### Environment Variables

| Variable | Description |
|---|---|
| `PORT` | Server port (default: 5000) |
| `NODE_ENV` | Application environment |
| `MONGODB_URI` | MongoDB connection URI |
| `MONGODB_DB_NAME` | Database name |
| `CLIENT_URL` | Frontend application URL |
| `AUTH_JWKS_URL` | Better Auth JWKS endpoint |
| `AUTH_ISSUER` | Expected JWT issuer |
| `AUTH_AUDIENCE` | Expected JWT audience |
| `AUTH_JWT_ALGORITHM` | JWT signing algorithm |
| `STRIPE_SECRET_KEY` | Stripe secret key |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret |
| `STRIPE_PRICE_ID` | Stripe Premium Price ID |
| `IMGBB_API_KEY` | ImgBB API key |

### Run Locally

```bash
npm run dev
```

The API runs at:

```text
http://localhost:5000
```

Build and start:

```bash
npm run build
npm start
```

## Authentication & Authorization

PizzaHub uses Better Auth in the client application. The backend independently verifies access tokens using `jose` and the client's JWKS endpoint.

Authentication flow:

1. Users sign in through the client application.
2. The client obtains a short-lived JWT.
3. The token is sent to the server using the Bearer authorization header.
4. The server verifies the token signature, issuer, audience, and expiration.
5. The authenticated user is loaded from MongoDB.
6. Role-based middleware controls access to protected resources.

User roles and account status are checked on the server. Blocked accounts and unauthorized requests are rejected.

## API Overview

Base URL: `/api`

| Method | Endpoint | Access |
|---|---|---|
| GET | `/health` | Public |
| GET | `/menu` | Public |
| GET | `/menu/featured` | Public |
| GET | `/menu/:id` | Authenticated |
| POST | `/menu` | Vendor |
| PATCH / DELETE | `/menu/:id` | Menu owner |
| GET | `/menu/mine` | Vendor |
| GET | `/menu/admin/all` | Admin |
| PATCH | `/menu/admin/:id/status` | Admin |
| POST | `/orders` | Customer |
| GET | `/orders/mine` | Customer |
| GET | `/orders/vendor` | Vendor |
| GET | `/orders/admin/all` | Admin |
| PATCH | `/orders/:id/cancel` | Customer |
| PATCH | `/orders/:id/decision` | Vendor |
| GET / PATCH | `/users/me` | Authenticated |
| GET | `/users` | Admin |
| GET | `/subscriptions/plans` | Public |
| POST | `/subscriptions/checkout` | Vendor |
| GET | `/subscriptions/me` | Vendor |
| POST | `/subscriptions/webhook` | Stripe |
| GET | `/transactions/mine` | Vendor |
| GET | `/transactions` | Admin |
| GET | `/events` | Authenticated / Public |

## Advanced Search

The menu endpoint supports backend-driven filtering, sorting, and pagination.

```text
GET /api/menu?search=pizza&category=Classic&location=Dhaka&sortBy=price&sortOrder=asc&page=1&limit=10
```

Available parameters:

- `search` — Search by menu information.
- `category` — Filter by category.
- `location` — Filter by location.
- `sortBy` — Sort by price or creation date.
- `sortOrder` — Ascending or descending.
- `page` — Page number.
- `limit` — Results per page (maximum 50).

Only approved menu items are available through the public menu API.

## Stripe Premium Payment

Vendors can upgrade to Premium with a **$70 USD one-time payment**.

The payment flow uses Stripe Checkout in `payment` mode.

- The backend validates the configured Stripe Price before creating Checkout Sessions.
- Webhook signatures are verified using the raw request body.
- Premium activation happens only after a verified successful payment.
- Only vendor accounts can activate Premium.
- Transactions are recorded idempotently to prevent duplicate processing.

Configured webhook events:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.expired`

For local webhook testing:

```bash
stripe listen --forward-to localhost:5000/api/subscriptions/webhook
```

Stripe test card:

```text
4242 4242 4242 4242
```

Use any future expiry date and a valid three-digit CVC in Stripe test mode.

## Database Collections

| Collection | Purpose |
|---|---|
| `users` | User accounts and authentication data |
| `menuItems` | Pizza and menu information |
| `orders` | Customer orders and status history |
| `transactions` | Vendor Premium payment records |

Database indexes are initialized when the server starts.

## Deployment

The backend is deployed on Render.

For deployment:

1. Connect the server repository to your hosting provider.
2. Set the build command to `npm install && npm run build`.
3. Set the start command to `npm start`.
4. Configure all required environment variables.
5. Set the frontend origin in `CLIENT_URL`.
6. Configure the Better Auth JWKS URL, issuer, and audience to match the client application.
7. Configure the Stripe webhook endpoint:

```text
https://your-server-domain/api/subscriptions/webhook
```

Keep all secrets in environment variables. Never commit `.env` or expose private API keys.

## Related Repository

**Frontend:** [PizzaHub Client](https://github.com/minhazulkader/PizzaHub-Client)
