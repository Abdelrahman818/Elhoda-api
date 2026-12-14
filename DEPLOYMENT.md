# Image storage deployment

Product and category images are uploaded by the Express API to Cloudinary using the server-side SDK. Uploads accept JPEG, PNG, and WebP, with a 3.5 MiB maximum per file, a 3.5 MiB aggregate file-byte limit, a 4 MiB complete multipart-request limit, and at most 10 files per request/product. Multipart fields are limited to 10 fields of 16 KiB each. Files are held in memory only and are never written to the API filesystem. Admin-only routes continue to run `verifyAdmin` before multipart parsing.

Vercel documents a 4.5 MB maximum request payload for Functions ([payload limit](https://vercel.com/docs/functions/runtimes#size-limits)). The documented error/limit is not presented as plan-specific; the Vercel plan used by a deployment must still be confirmed for its other function/runtime limits. The API's 4 MiB full-request cap stays below that request limit and the separate aggregate-file limit prevents large multi-file buffering. The existing 8 MiB × 10 configuration could exceed Vercel's request limit and was not safe for that deployment. Current server-mediated uploads are retained to preserve the admin workflow. If future image requirements exceed these caps or uploads need to bypass function bandwidth/processing, implement signed direct-to-Cloudinary uploads with server-side admin authorization, upload-signature generation, strict folder/format/size constraints, and a final server-validated product-reference update; do not expose the Cloudinary API secret or let the browser edit product references directly.

## Production launch checklist

Do not treat a successful build as production readiness. Complete and verify each item for the actual hosting providers before directing customer traffic.

### Environment and service configuration

Use Node.js 24.x for the API and Node.js 20.9 or newer for the Next.js frontend build/runtime. The API pins 24.x in `package.json`.

### Local API environment

The API and its database/index, image-migration, and local-seed scripts load `.env.local` before `.env`. Existing process environment variables take precedence, and values in `.env.local` take precedence over `.env`. Copy `.env.local.example` to `.env.local`, then replace the local secret and configure credentials for any external services you use. `.env.local` is ignored by Git; do not commit real credentials. Production should use the hosting provider's protected environment settings.

Configure these variables in the **API host's protected environment settings**:

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | Yes | Set to `production`. |
| `PORT` | Host-dependent | Use the port assigned by the API host, or `8080`. |
| `DATABASE_CONNECTION_STRING` | Yes | Production MongoDB URI; use a least-privilege application user. |
| `FRONTEND_URL` | Yes | Comma-separated exact HTTPS origins, without paths or trailing slashes. |
| `TOKEN_SECRET_KEY` | Yes | Random secret of at least 32 characters; store and rotate via the host's secret manager. |
| `FIREBASE_PROJECT_ID` | For Firebase customer sign-in | Firebase project used by storefront customer sign-in; must match the frontend project. |
| `FIREBASE_CLIENT_EMAIL` | For service-account auth | Firebase service-account email; configure together with `FIREBASE_PRIVATE_KEY`, or use host Application Default Credentials. |
| `FIREBASE_PRIVATE_KEY` | For service-account auth | Firebase service-account private key; keep server-only and encode newlines as `\n` if required by the host. |
| `CLOUDINARY_CLOUD_NAME` | Yes | Cloudinary account/environment name. |
| `CLOUDINARY_API_KEY` | Yes | Cloudinary server API key. |
| `CLOUDINARY_API_SECRET` | Yes | Cloudinary server API secret; never expose to the browser. |
| `CRON_SECRET` | For Vercel scheduled cleanup | High-entropy bearer secret used by the image-deletion Cron endpoint; configure it only in protected API deployment settings. |
| `TRUST_PROXY` | If applicable | Set only to the actual trusted proxy hop count/setting required by the host; leave unset otherwise. On Vercel, the API uses exactly one trusted proxy hop because Vercel overwrites `X-Forwarded-For` with the public client IP; `TRUST_PROXY` does not override this platform setting. |
| `GMAIL_APP_PASS` | No | Used only by a legacy, unmounted Gmail helper; do not configure unless that flow is deliberately implemented and tested. |

The storefront and dashboard deployments should set `NEXT_PUBLIC_API_URL` to the public HTTPS API origin (without `/api`). `NEXT_PUBLIC_BASE_API_URL` remains supported for existing deployments. Do not put database credentials, Cloudinary credentials, Firebase service-account credentials, or `TOKEN_SECRET_KEY` in any `NEXT_PUBLIC_*` variable. The storefront also needs the public Firebase web-app values shown in its `.env.example`; these must identify the same project as `FIREBASE_PROJECT_ID`. The API template is [`.env.example`](./.env.example).

Enable Firebase Email/Password and Google providers in Firebase Authentication and add every storefront origin (including production and staging) to Firebase's authorized domains. The browser signs users in with Firebase; the API verifies the Firebase ID token at `POST /api/auth/firebase` and exchanges it for an API JWT used by protected customer routes. Email/password accounts must verify their email before the API creates or links a customer account. Store Firebase Admin credentials only in the API host's protected environment settings.

Firebase configuration is not part of API startup validation so a missing Firebase setting cannot disable unrelated API routes. Until `FIREBASE_PROJECT_ID` and valid Firebase Admin credentials are configured, `POST /api/auth/firebase` returns `503` and customer Firebase sign-in is unavailable.

For Firebase sign-in `503` responses, inspect the Vercel function logs. Admin initialization failures are logged separately with only whether the project ID, service-account email, and private key are configured; verification failures include the Firebase error code and Node version. Never expose or share the Firebase ID token or private key.

The API applies `patches/jwks-rsa+4.1.0.patch` during `postinstall` to load the ESM-only `jose` dependency with dynamic imports. Keep the patch and `postinstall` script until `jwks-rsa` fixes its CommonJS `require('jose')` imports; without it, Firebase Admin can fail to initialize with `ERR_REQUIRE_ESM`.

Set `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` in the API environment.
On startup, the API creates that account as the single superadministrator if
it does not exist. An existing administrator with that email is promoted to
superadministrator; an existing customer account with that email causes
startup to fail rather than being elevated. This environment bootstrap is the
only exception to immutable account roles. The superadministrator is hidden
from the dashboard's user list and cannot be deleted or demoted there. Only
the superadministrator can create administrator accounts through the separate
`POST /api/admin/admins` endpoint. Account roles are immutable after creation:
there is no endpoint to promote a customer or demote an administrator.
Administrators may manage customer accounts but cannot create accounts or edit
another user's personal details. Customer accounts are created through guest
registration; managed accounts can be suspended or reactivated, but not
deleted. Passwords must be at least 12 characters and no more than 72 UTF-8
bytes. Keep these credentials private; the configured email and password also
remain a dashboard login method.

Users can update their own name, phone, address, and governorate through the
authenticated profile endpoint. The API does not expose an administrator route
for editing another user's name, email, or profile data.

In MongoDB Atlas, allow network access only from the API host's stable egress addresses where supported, provision a least-privilege database user, and enable automated backups/point-in-time recovery if available. In Cloudinary, use the production environment and review usage limits, backups/versioning, and allowed transformations.

### Customer checkout and the separate admin dashboard

The storefront supports unauthenticated catalog browsing, but creating any new cash-on-delivery order requires a valid API-issued bearer token for an active account. `POST /api/orders` accepts only customer/contact/address/governorate/notes and product IDs, quantities, and selected options; the API associates the order with the authenticated account and rejects unauthenticated requests. It looks up current product prices and boolean stock availability, resolves the delivery estimate from MongoDB, and saves price snapshots, subtotal, delivery fee, and final COD total. It does not decrement stock because the product schema has only a boolean availability flag. The checkout request requires a UUIDv4 `Idempotency-Key`; reuse the same key for retries of one submission. Success responses contain only the order reference and calculated totals, not customer details. New orders are tracked through the authenticated owner-only `GET /api/orders/track/:orderId` route. The capability-key `GET /api/orders/guest-track/:orderId` route remains for tracking legacy guest orders; it returns only the order reference, status, and creation time. Keep that legacy key in session-scoped browser storage and send it as a header, never in the URL.

Order states are `pending`, `processing`, `shipped`, `in delivery`, and
`cancelled`. Active orders progress from pending to processing, shipped, and
in delivery; cancellation is allowed from each active state.
Cancelled orders are terminal. Legacy `completed` orders remain visible as
read-only delivered records.

Admin authorization uses the MongoDB user's `isAdmin` and `isSuperAdmin` flags. The API verifies its own HMAC-signed JWT locally using `TOKEN_SECRET_KEY` and looks up the current role for protected operations. Firebase sign-in only creates or links customer accounts; it cannot grant administrator access. The API links a verified Firebase identity to an existing account by its verified email and stores the Firebase UID privately, never in user responses.

Delivery fees are estimates entered by an administrator; there is no direct DHL or Bosta quote integration. Before checkout can be submitted, configure at least one area using the admin-only `PUT /api/admin/shipping-rates` endpoint with an API bearer token for an account authorized as an admin:

```json
{
  "rates": [
    { "governorate": "Cairo", "fee": 80 },
    { "governorate": "Giza", "fee": 90 }
  ]
}
```

`GET /api/shipping-rates` exposes only the configured area names and fee estimates for public checkout. Until rates are configured, checkout is disabled. The dashboard reads rates from the admin-protected `GET /api/orders/shipping-rates` endpoint and updates them with `PUT /api/admin/shipping-rates`; both require `Authorization: Bearer <API JWT>`. The API verifies the token locally and checks the corresponding active MongoDB user is an administrator. Never place the API signing secret or Cloudinary API secrets in dashboard/browser configuration.

Existing admin routes are:

Every route mounted under `/api/admin` is guarded by a bearer token validated
against the active user's current database role. Superadministrator-only
operations perform an additional role check.

- `GET /api/admin/stats`
- `PUT /api/admin/shipping-rates`
- `GET /api/dashboard`
- Product management: `GET /api/products/admin/all` lists all products for administrators; `POST /api/products`, `PATCH /api/products/:id`, `DELETE /api/products/:id`, and `DELETE /api/products/:id/images/:index` manage product records and images. `isActive=false` disables a product; `stock=false` marks it sold out. Public product routes hide disabled products and products in disabled categories; sold-out products remain visible but cannot be ordered.
- Category management: `GET /api/categories/admin/all` lists all categories for administrators; `POST /api/categories`, `PATCH /api/categories/:id`, and `DELETE /api/categories/:id` manage categories. Disabled categories are hidden from public category and product listings.
- Contact management: `GET /api/contact`, `GET /api/contact/new`, `GET /api/contact/search/:search`, `GET /api/contact/read`, `GET /api/contact/:id` (mark as read), and `DELETE /api/contact/:id`. Creating a contact message is public.
- Order management: `GET /api/orders`, `GET /api/orders/shipping-rates` (admin only), `PATCH /api/orders/:id`, and `DELETE /api/orders/:id`. Creating an order uses the rate-limited, customer-authenticated `POST /api/orders`; owner-only tracking uses `GET /api/orders/track/:orderId`. Public checkout reads delivery estimates from `GET /api/shipping-rates`. The capability-key guest tracking route is retained for legacy orders only.
- User management: `GET /api/users`, `GET /api/users/search/:search`, and `GET /api/users/filter` support role/status filtering; `PATCH /api/users/:id/status` lets administrators suspend/reactivate customers (only the superadmin can change another administrator's status). There is no user creation or role-change route. `POST /api/admin/admins` is a separate superadmin-only endpoint for creating administrator accounts. There is no user deletion route. Client accounts are created through public guest registration, not by administrators. Profile edits remain self-service only.

List endpoints for products, orders, users, and contact messages accept `page` and `limit` query parameters. The default page size is 25 and the maximum is 100; responses retain their `data` array and include `pagination: { page, limit, hasMore }`. Product listing/category endpoints and contact listings accept `search`; contact listings also accept `status=all|unread|read` and `sort=newest|oldest` (defaults: `all` and `newest`). User listings accept `roleFilter=all|admin|client` and `statusFilter=all|active|suspended`. Search terms are escaped and limited to 100 characters. Dashboard catalog pages fetch bounded pages until all products are loaded; storefront lists remain paginated. MongoDB indexes support the list filters/sorts; verify actual query plans and latency against production-like data before release.

Order status transitions allow `pending → processing → shipped → in delivery`; cancellation is allowed from each active state, and `cancelled` is terminal. Legacy `completed` orders remain read-only delivered records. Payment status transitions allow `unpaid → paid → refunded`. Unchanged values are allowed, and admin order/payment-status changes are recorded in the audit collection. Confirm that these state transitions match the business policy before release.

Customer profile, cart/favorites, user-order-list, order creation, and account-based order-tracking routes require authentication. The legacy guest tracking route requires the original checkout UUIDv4 key and returns no customer or product details. No customer details, product writes, category writes, order lists, or order status management are public.

The API allows only exact HTTPS origins listed in `FRONTEND_URL`. For the production storefront, either `https://elhodah.shop` or `https://www.elhodah.shop` in that list enables both exact first-party origins; the apex domain redirects visitors to `www`. Include the dashboard origin `https://dashboard.elhodah.shop` in the comma-separated allowlist. Do not use a wildcard, suffix matching, or `*`; unlisted origins must remain blocked. Authentication uses explicit bearer headers, not cookies. [`.env.example`](./.env.example) contains placeholders only.

The order endpoint uses the existing in-memory write limiter (20 requests per IP per hour), in addition to requiring authentication. This protects a single process but is not shared across serverless instances or restarts; configure a shared rate-limit store at the host before production if the deployment uses multiple instances.

### Security, rollout, and recovery

- Rotate every credential that has ever been committed or exposed, including Cloudinary, database, mail-provider, and token-signing credentials. Removing a file from the current Git index does **not** remove it from commit history. Review access logs and decide with repository owners whether to perform coordinated history rewriting; rotation is required regardless.
- Ensure `.env` files, service-account keys, logs, build outputs, and local uploads are ignored and not tracked. The API `.env` and frontend development log files are untracked from the current index but retained locally. Confirm this is reflected in the eventual commit.
- Serve both sites over HTTPS. Set `FRONTEND_URL` to the exact browser origins, and configure the proxy setting only after confirming the host's topology. Health probes: `GET /health/live` for process liveness and `GET /health/ready` for readiness (returns 503 until MongoDB is connected).
- Deploy to a staging environment first. Verify admin authentication, product/category upload, image replacement/removal, storefront image delivery, checkout pricing, order status, email (if enabled), and logs. Confirm failed DB/provider requests do not leave inconsistent product records.
- Back up MongoDB and the legacy uploads directory before migrating images. Use the repeatable migration procedure below; keep original files until counts, sampled images, and all failures have been verified.
- The persistent `npm start` server creates/verifies required model indexes once before listening. For serverless deployments, create them once as a deployment/pre-release operation before routing traffic; do not create indexes per request or concurrently from every function instance. Run `node scripts/ensure-database-indexes.js` from the API directory with the intended database URI in the protected environment. This includes the unique order-idempotency and pending-image-deletion indexes plus the product, user, contact, audit, and shipping-rate indexes. Resolve duplicate-data or permissions errors before release.
- Take a verified database backup before schema/data changes and document the provider-specific rollback procedure. Roll back application release and environment changes together if health checks or smoke tests fail. Do not delete Cloudinary assets or legacy files as part of rollback until references are checked.
- The built-in API rate limiter uses process memory. If deploying multiple API instances or requiring limits to persist across restarts, configure a shared rate-limit store before launch. Confirm configured limits are appropriate for legitimate storefront traffic.
- Re-run `npm audit --omit=dev` for both projects immediately before release; dependency advisories change over time. Record the command output with the release evidence rather than relying on a prior audit result.
- The API `.env` and the frontend development logs were tracked in Git and are now removed from the index while their local copies are preserved. API `node_modules` was also tracked despite being ignored; it is now removed from the index and remains installed locally. These index deletions must be included in the eventual cleanup commit.
- New-order tracking and user-order listings require API authentication and owner matching. The legacy guest capability route requires its original random checkout key; lookup by sequential order number alone is unavailable.

Order creation requires an authenticated user. The API derives product prices and delivery fees from current server-side records and sets the cash-on-delivery payment method/status and initial order status itself; browser-provided totals/statuses are rejected. The current product model has an in-stock boolean rather than quantity inventory, so checkout validates availability but does not reserve or decrement stock. Add transactional inventory reservation before enabling quantity-based stock or concurrent limited-inventory sales.

## Cloudinary setup

1. Create or select a Cloudinary product environment in the Cloudinary dashboard.
2. Copy its cloud name and API key/secret into the API host's secret/environment-variable manager. Do not set the API secret in any `NEXT_PUBLIC_*` variable or in the frontend deployment.
3. Add the following server-side environment variables:
   - `CLOUDINARY_CLOUD_NAME`
   - `CLOUDINARY_API_KEY`
   - `CLOUDINARY_API_SECRET`
4. No unsigned upload preset or frontend Cloudinary configuration is required. The API signs and performs uploads using the official Cloudinary SDK.
5. Keep the existing `DATABASE_CONNECTION_STRING` and `FRONTEND_URL` configured for the API. Set `NEXT_PUBLIC_API_URL` in the frontend deployment to the publicly reachable API origin; `NEXT_PUBLIC_BASE_API_URL` remains supported for existing deployments.

See [`.env.example`](./.env.example) for API variable names and placeholders only. Secrets belong in the deployment platform's protected environment settings.

Cloudinary asset URLs are stored in the existing product `images` array and category `imgUrl` field. Product `imagePublicIds` and category `imgPublicId` retain the Cloudinary identifiers needed for lifecycle cleanup. Existing response fields remain unchanged. Storefront and admin image elements request automatic format/quality and width-limited, aspect-ratio-preserving Cloudinary transformations; local legacy URLs continue to use the API base URL.

The storefront keeps its existing native `<img>` elements and receives transformed Cloudinary URLs, so no `next/image` remote-host allowlist is needed.

## Migrating existing local uploads

Back up the database and the API's `uploads` directory before migration. Set the Cloudinary credentials and `DATABASE_CONNECTION_STRING` in the API environment, then run from the `api` directory:

```sh
node scripts/migrate-images-to-cloudinary.js
```

The script migrates legacy `/uploads/...` product and category references and saves the Cloudinary URL/public ID to MongoDB one image at a time. Existing files are **not deleted**. Already migrated entries are skipped on subsequent runs, so the command is safe to repeat. Unsupported extensions, unreadable files, and provider/database failures are reported and cause a non-zero exit code; resolve those entries and rerun. Review the summary and verify representative storefront/admin images from the deployed site before manually archiving or removing the originals.

The API keeps `/uploads` static serving for pre-migration records and legacy/category assets. New product and category uploads do not depend on persistent local storage. Do not remove this compatibility route or old files until database migration and image-delivery verification are complete.

## Operations and verification

From `api`, run `npm ci`, `npm test`, and `npm start` in staging; from `frontend`, run `npm ci`, `npm run lint`, `npm run build`, and `npm start`. Confirm health endpoints, admin authentication, invalid/oversized upload rejection, product/category create/edit/delete, image display, checkout pricing/idempotency, order ownership, and expected CORS behavior using staging services.

Cloudinary deletions are persisted in MongoDB and retried with exponential backoff. The local persistent `npm start` process runs the existing in-process worker (an immediate pass followed by a `setInterval` pass every minute). For Vercel, set the project's root directory to `api` so the existing root `index.js` Express entry point and `vercel.json` are used. Serverless invocations do not start the interval; `vercel.json` instead invokes `GET /api/cron/image-deletions` every five minutes, which is dispatched by Express at that exact path. The route requires `Authorization: Bearer <CRON_SECRET>`, as sent by Vercel Cron when `CRON_SECRET` is configured in the Vercel project environment. Generate a unique high-entropy value (for example, `openssl rand -hex 32`), configure the same secret in Vercel's protected environment settings for every environment that runs Cron, and never put it in frontend variables. Missing configuration returns 503; missing or invalid authorization returns 401. The endpoint processes at most the existing batch of 20 jobs per invocation and responds with processed/pending counts. MongoDB's atomic claim and two-minute lock prevent simultaneous workers from claiming the same eligible job; expired locks make interrupted jobs retryable. Provider/database latency can delay later jobs, and Cron execution frequency and function limits depend on the Vercel plan. Monitor function failures and the pending queue, and use a Vercel plan that supports the configured five-minute schedule.

Investigate `cleanupPending` responses and inspect the `pendingimagedeletions` collection (`publicId`, `context`, `attempts`, `nextAttemptAt`, `lastError`) when retries continue; do not manually delete assets until references across products and categories have been checked. Product/category records are saved or removed before old Cloudinary assets are queued for deletion. There remains a narrow cross-service race if an asset is re-referenced after the final reference check but before Cloudinary deletion; normal upload workflows generate unique IDs, and migration uses deterministic IDs only for retrying the same record/image.

The legacy Gmail verification helper is not mounted on an API route, and no active email verification flow is implemented by the API. A mocked unit test exercises its Nodemailer call path without sending email; configure and verify a real transactional email provider only after selecting and implementing the production flow. Automated tests do not make real Cloudinary, MongoDB, or email-provider requests.
