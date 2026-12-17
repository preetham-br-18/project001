# Security Summary

Full-stack security audit and hardening of **VirIntern** preserving the existing React + TypeScript frontend, Express backend (`server.ts` / `api/index.mjs`), Firebase Authentication + Cloud Firestore (`virintern-a327c`), Cashfree + Razorpay Standard Checkout, Google Drive delivery, and Vercel serverless architecture.

## Vulnerability Inventory & Fixes

| Severity | Finding | Location | Remediation Implemented |
|---|---|---|---|
| **Critical** | Unauthenticated / unscoped SSE stream exposed live user profiles, purchase events, and emails | `server.ts` (`/api/live-events`, `broadcastEvent`) | Require Firebase ID token via Bearer header or `?token=`, scope `sseClients` by `uid` / verified admin status, sanitize user and purchase payloads, and strip emails from leaderboard broadcasts. |
| **Critical** | Firestore `users/{userId}` allowed self-updating `isSuspended` and `hasPaidPackage`, and setting `hasPaidPackage: true` on `create` | `firestore.rules` (`users/{userId}`) | Removed `isSuspended` and `hasPaidPackage` from non-admin `affectedKeys().hasOnly(...)` on `update` and enforced `hasPaidPackage == false` (when present) on non-admin `create`. |
| **Critical** | Missing Razorpay webhook signature verification & replay protection | `src/utils/razorpayUtils.ts`, `server.ts` (`/api/razorpay/webhook`) | Added timing-safe `verifyRazorpayWebhookSignature`, `webhookRateLimiter`, event replay idempotency (`processed_razorpay_events.json`), INR + paise verification before granting access, and refund revocation. |
| **High** | Cross-student `certificates/{certificateId}` direct `get` exposed private `userId`/`userEmail`, and public `/api/certificates/:certificateId` returned `userId` | `firestore.rules`, `server.ts` | Restricted Firestore `certificates/{certificateId}` `get` to `isAdmin() || resource.data.userId == request.auth.uid` (public verification uses zero-PII `publicVerifications`) and stripped `userId`/`userEmail` from public API certificate lookups. |
| **High** | Company `shortlists/{shortlistId}` readable by students (leaking `privateNotes`) and lacked schema validation | `firestore.rules`, `server.ts` | Restricted `shortlists` Firestore `get`/`list` strictly to `isAdmin()` or owning approved company (`isApprovedCompany`), added `isValidShortlist`, locked immutable `companyId`/`studentId`/`createdAt`, and enforced `requireApprovedCompanyOrAdmin` on Express shortlist routes. |
| **High** | Missing `comp` guard on `GET /api/applications` (`comp && comp.verificationStatus !== 'approved'`) and unlocked student `status` on `/api/applications/sync` | `server.ts` | Enforced `!comp || comp.verificationStatus !== 'approved'` and prevented non-admin callers from mutating application `status` via sync. |
| **High** | Sync `isServerAuthorizedAdmin()` bypassed Firebase custom claims and `/adminUsers/{uid}` checks across route handlers and frontend RBAC | `server.ts`, `firestore.rules`, `src/contexts/AuthContext.tsx` | Switched protected backend routes to async `isServerAuthorizedAdminForRequest` / `requireAdmin` / `requireApprovedCompanyOrAdmin`, added custom claims (`admin == true || role == 'admin'`) to `firestore.rules` `isAdmin()`, and read `getIdTokenResult().claims` in `AuthContext.tsx`. |
| **High** | Protected Express endpoints and client fetches missed Bearer tokens or exposed Drive links in list/broadcast responses | `server.ts`, `src/services/dataService.ts`, `src/components/StudentDashboard.tsx` | Attached `Authorization: Bearer <idToken>` across `dataService.ts`, `StudentDashboard.tsx`, and SSE connections; sanitized `purchases` list/SSE broadcasts via `sanitizePurchaseForClient(..., false)`; removed legacy `/api/auth/register` & `/api/auth/login` (`410`) and stripped legacy `password`/`passwordHash` fields from `usersStore`. |
| **Medium** | `Math.random()` used for credential document IDs; permissive Firestore validation on `referrals`, `assignments`, `capstones`, `e_agreements`, and `emailLogs` | `src/utils/documentSecurity.ts`, `server.ts`, `firestore.rules` | Replaced `Math.random()` ID generation with CSPRNG (`crypto.getRandomValues` / `crypto.randomBytes`); added `isValidReferral` (`status in ['signed_up', 'registered']`, `rewardAmount == 0`, `rewardPaid == false` on student create), `isValidAssignment`, `isValidCapstone`, `isValidEAgreement`, and `isValidEmailLog`. |
| **Medium** | Missing Express sliding-window rate limiting on payment, webhook, evaluation, and public lookup endpoints | `server.ts` | Added `paymentRateLimiter`, `webhookRateLimiter`, `lookupRateLimiter`, and `evalRateLimiter` returning HTTP `429` with `Retry-After`. |
| **Low** | Server response headers & fingerprint exposure | `server.ts` | Disabled `x-powered-by`, enabled `trust proxy: 1`, and added `X-Content-Type-Options: nosniff` + `Referrer-Policy: strict-origin-when-cross-origin` on `/api/*`. |

---

## PoC Verification

### 1. Automated Security & Regression Test Suite (`npx tsx --test src/utils/*.test.ts`)
- Executed: `npx tsx --test src/utils/*.test.ts`
- Observed result: **12 suites, 61 tests — 61 passed, 0 failed (`3802ms`)**, including `src/utils/securityAudit.test.ts`:
  - **Auth & Legacy Lockdown**: Verified `401` on unauthenticated private/SSE endpoints, `401` on expired JWT and `anonymous` provider tokens, `410` on `/api/auth/register` and `/api/auth/login`, and stripping of legacy `password`/`passwordHash` fields on `/api/users/:uid`.
  - **IDOR, Escalation & AI Preview**: Verified `403` on cross-user profile/performance/submission reads, `403` on `role: 'admin'` self-assignment, server clamping of forged `hasPaidPackage`/`progress`/`status`/`rubricScore`, custom-claim admin access (`200`), and read-only `previewOnly: true` behavior on `/api/gemini/evaluate-task`.
  - **Company Tenant Isolation**: Verified `403` for unverified/pending companies on `/api/candidates`, `/api/shortlists`, `/api/opportunities`, and `/api/applications`; verified cross-company `403` on `GET`/`PUT`/`DELETE /api/shortlists`.
  - **Payment & Webhook Integrity**: Verified zero `googleDriveUrl` in `/api/paid-products` and unpaid `/api/purchases`, server-computed `49900` paise order amount ignoring forged `amount: 1`, `400` on tampered Razorpay payment signature, `401` on missing/invalid webhook `x-razorpay-signature`, `200` unlock on valid HMAC-SHA256 `payment.captured` webhook, `{ received: true, duplicate: true }` replay idempotency, and access revocation (`403`) after valid `refund.processed` webhook.
  - **PII, CSPRNG & Rate Limiting**: Verified 20 distinct CSPRNG IDs matching `/^VI-CERT-2026-WEBDE-\d{6}$/`, zero `userEmail`/`userId` on public `/api/certificates/:id` (with `status: 'revoked'` preserved), zero emails on `/api/leaderboard`, and HTTP `429` + `Retry-After` on `/api/documents/verify/:id` burst requests.

### 2. TypeScript Check, Vite Build, and Vercel Serverless Bundle
- `tsc --noEmit`: passed cleanly with `0` errors.
- `npm run build` (`vite build && node scripts/build-api.mjs`): succeeded cleanly.
- `VERCEL=1 NODE_ENV=production node -e "import('./api/index.mjs').then(m => console.log('api/index.mjs default export:', typeof m.default))"`: printed `api/index.mjs default export: function`.
- Client bundle inspection (`dist/assets/*.js`): zero secret values present.

### 3. Remaining Boundaries & Notes
- **Firestore Rules Emulator (`firestore.rules.test.ts`)**: `firestore.rules`, `firebase-blueprint.json`, `security_spec.md`, and `firestore.rules.test.ts` were updated and static-audited, but the local test environment lacks a Java runtime required to boot the Firebase Firestore Emulator, so `firestore.rules.test.ts` and `firebase deploy --only firestore:rules` should be run in CI or locally with Java + Firebase CLI before deployment.
- **Dependency Audit (`bun audit`)**: Previously flagged two transitive advisories in `@grpc/grpc-js@1.9.16` under `firebase > @firebase/firestore` (`GHSA-m9gg-hp2v-232j` [high], `GHSA-f596-whhp-79r4` [low]). Server-side Firestore REST calls (`server.ts`) do not use `@grpc/grpc-js`; client upgrade follows upstream `firebase` SDK releases.
- **Serverless In-Memory Rate Limiter**: In multi-instance Vercel serverless deployments, `createRateLimiter` operates per-warm-instance; configure Vercel Edge/WAF rate limiting or Redis/Upstash backing for strict global cross-instance quotas.
