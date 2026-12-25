# VirIntern Production Deployment, Migration & Operations Guide

This guide covers deploying and operating the upgraded VirIntern platform while preserving existing Firebase Authentication, Cloud Firestore, Razorpay Standard Checkout, Vercel serverless API bundling, Gemini evaluation features, Store products, and optional isolated VEIE code evaluation.

## 1. Local Installation

```bash
npm install
cp .env.example .env
# Populate required variables in .env (never commit .env)
npm run dev
```

Development server listens on `http://localhost:3000`.

## 2. Production Build & Type Verification

```bash
npx tsc --noEmit
npm run build
```

`npm run build` runs `vite build && node scripts/build-api.mjs`, bundling the Vercel serverless Express entry point into `api/index.mjs` and verifying zero `.ts` or Vite imports leak into the serverless bundle.

## 3. Environment Variables

See `.env.example` for exact variable names and descriptions. Never place secrets in `VITE_*` variables.

### Required for Core Production Platform
- `RAZORPAY_KEY_ID` (live `rzp_live_...` key for production)
- `RAZORPAY_KEY_SECRET` (server-only)
- `RAZORPAY_WEBHOOK_SECRET` (dedicated webhook secret; avoids fallback to `RAZORPAY_KEY_SECRET`)
- `GEMINI_API_KEY` (server-only, used by `/api/gemini/*`)

### Recommended for Durable Serverless Persistence & Signing
- `FIREBASE_SERVICE_ACCOUNT_JSON` (or `GOOGLE_SERVICE_ACCOUNT_JSON`): enables durable Firestore REST persistence for:
  - `veieAssessments_private`
  - `veieEvidenceBundles`
  - `veieCredentials`
  - `veieHiddenCommitments`
  - `veieAuditLogs`
  - `razorpayWebhookEvents` (cross-instance idempotency)
- `VEIE_SIGNING_PRIVATE_KEY_PEM`: persistent Ed25519 signing key so issued credentials remain verifiable across Vercel cold starts (instead of ephemeral `/tmp`).

### Optional External Code Execution Infrastructure
- `SANDBOX_RUNNER_URL`: HTTPS URL of the isolated `sandbox-runner` service (required to use HTTPS in production; metadata IPs and embedded credentials are rejected).
- `SANDBOX_RUNNER_TOKEN`: shared bearer token required for all API↔runner requests in production.
- `SANDBOX_RUNNER_HOST`: optional bind address for the external runner container (defaults to `127.0.0.1`).
- `VEIE_STRICT_SERVER_ASSESSMENTS`: defaults to `true`. Keeps student evaluations locked to admin-published, versioned server-controlled assessments.

## 4. Firebase & Security Rules Deployment

1. Confirm target Firebase project (`virintern-a327c`).
2. Deploy updated Firestore rules:
   ```bash
   firebase deploy --only firestore:rules --project virintern-a327c
   ```
3. Verify the four newly locked server-only collections deny all client access:
   - `veieAssessments_private`
   - `veieHiddenCommitments`
   - `veieKeyring`
   - `razorpayWebhookEvents`
4. Keep Firebase Authentication email verification enabled for Email/Password users and Google Sign-In enabled as configured.

## 5. Data Migration Notes

- No destructive schema migration is required for existing students, companies, opportunities, applications, shortlists, purchases, or certificates.
- Existing `veieCredentials`, `veieEvidenceBundles`, `veiePublicVerifications`, and `veieAuditLogs` remain backward-compatible. New credentials optionally include `assessmentId`, `assessmentVersion`, and `assessmentDigest`.
- On first startup, `VeieStorage` seeds the default published assessment definition (`veie-swe-order-pricing-v1`) if no custom assessments are present. Administrators can publish new immutable versions via `POST /api/veie/admin/assessments/:assessmentId/versions`.
- Until `FIREBASE_SERVICE_ACCOUNT_JSON` is configured, Vercel serverless storage operates in `ephemeral-tmp` mode and surfaces a clear durability warning in the VEIE Admin Console.

## 6. Razorpay Live & Webhook Setup

1. In Razorpay Dashboard → **Settings → Webhooks**, add:
   - URL: `https://virintern.vercel.app/api/razorpay/webhook`
   - Secret: generate a dedicated high-entropy secret and save it in Vercel as `RAZORPAY_WEBHOOK_SECRET`.
   - Events: `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`.
2. Out-of-order safety:
   - `payment.captured` / `order.paid` will never re-grant access to an already `refunded` purchase.
   - Amount mismatch events will never overwrite an already `successful` purchase with `failed`.
   - Processed event IDs are deduplicated in memory, disk, and (when configured) Firestore `razorpayWebhookEvents`.

## 7. Vercel Deployment Checklist

1. Connect the repository to Vercel with build command `npm run build` and output directory `dist`.
2. Configure environment variables in Vercel Project Settings (**Production** scope).
3. Ensure `vercel.json` routes `/api/(.*)` to `/api/index` (`api/index.mjs`).
4. Verify `/api/health` returns `{ "status": "ok" }` and `/api/veie/status` returns HTTP `200` (even when `SANDBOX_RUNNER_URL` is intentionally unconfigured).
5. Confirm production error responses return generic messages (`Internal server error.`) without stack traces or env var names.

## 8. External Isolated Sandbox Runner Infrastructure

Untrusted student code must **never** execute inside `server.ts` or Vercel serverless functions. To enable live code evaluation:

1. Deploy `sandbox-runner/` on an isolated container host (Docker/gVisor/Firecracker recommended — e.g., Google Cloud Run/GKE Autopilot with gVisor, Fly.io microVMs, or dedicated VPC VM).
2. Build and run with strict isolation:
   ```bash
   docker build -t virintern-sandbox-runner ./sandbox-runner
   docker run -d \
     --name veie-sandbox \
     --user 1000:1000 \
     --read-only \
     --tmpfs /tmp:size=64m,noexec,nosuid,nodev \
     --cap-drop=ALL \
     --security-opt=no-new-privileges \
     --pids-limit=64 \
     --memory=256m \
     --cpus=1.0 \
     -e NODE_ENV=production \
     -e SANDBOX_RUNNER_TOKEN="<strong-random-token>" \
     -e SANDBOX_RUNNER_HOST="0.0.0.0" \
     -e SANDBOX_RUNNER_PORT="4100" \
     virintern-sandbox-runner
   ```
   Do **not** mount `/var/run/docker.sock`, host secrets, or Firebase/Razorpay credentials into the runner container. Terminate TLS in front of the runner via a reverse proxy / HTTPS load balancer and restrict ingress to the VirIntern API.
3. Set `SANDBOX_RUNNER_URL=https://<your-runner-domain>` and `SANDBOX_RUNNER_TOKEN=<same-token>` in Vercel.
4. Confirm `GET /api/veie/status` reports `sandboxHealth.available: true`, `authRequired: true`, and `nonRoot: true`.

## 9. Manual / External Configuration Checklist

- [ ] Set `RAZORPAY_WEBHOOK_SECRET` in Vercel and register webhook URL in Razorpay Dashboard.
- [ ] Add `FIREBASE_SERVICE_ACCOUNT_JSON` in Vercel for durable Firestore persistence and cross-instance webhook idempotency.
- [ ] Generate and store `VEIE_SIGNING_PRIVATE_KEY_PEM` (Ed25519 PKCS#8 PEM) in Vercel so signatures survive cold starts.
- [ ] Deploy `firestore.rules` to `virintern-a327c`.
- [ ] Provision isolated HTTPS `sandbox-runner` container host and set `SANDBOX_RUNNER_URL` + `SANDBOX_RUNNER_TOKEN` only if live isolated student code execution is enabled.
- [ ] Monitor upstream Firebase SDK updates for the transitive `@grpc/grpc-js@1.9.16` advisories reported by `bun audit` (do not force incompatible major overrides that break Firestore).
