# VirIntern Complete Platform Upgrade — Security & Delivery Report

This report summarizes the targeted security hardening, reliability upgrades, verification results, and manual deployment checklist completed on the existing VirIntern codebase without rebuilding the app or removing existing features.

# Security Summary

## Issues Addressed

1. **Server-Controlled VEIE Assessments & Anti-Tampering**
   - **Risk**: Non-admin callers could previously submit client-defined `testCases` and `rubricRequirements` to `POST /api/veie/evaluate` and obtain signed credentials without running platform-approved assessments or hidden tests.
   - **Fix**: Added immutable, versioned server assessment definitions (`src/veie/assessments.ts`), safe public/student catalog routes (`GET /api/veie/assessments`, `GET /api/veie/assessments/:assessmentId`) that strip all hidden test templates and source code, and admin lifecycle routes (`GET/POST /api/veie/admin/assessments`, `POST /api/veie/admin/assessments/:assessmentId/versions`, `PATCH /api/veie/admin/assessments/:assessmentId/status`). Non-admin evaluations now reject client-supplied `testCases`, `rubricRequirements`, `hiddenTestDefinitions`, `deterministicHiddenSeed`, and `humanApproval` with HTTP `403`, require a published `assessmentId`, enforce mandatory hidden-test execution, and bind issued Ed25519 credentials to `assessmentId`, `assessmentVersion`, and `assessmentDigest`.

2. **Durable Persistence & Signing-Key Visibility on Serverless**
   - **Risk**: VEIE records and Ed25519 keys previously fell back silently to Vercel `/tmp`, risking loss of credentials and signing keys across cold starts.
   - **Fix**: Added an optional durable Firestore REST persistence adapter (`src/veie/firestoreAdapter.ts`) activated when `FIREBASE_SERVICE_ACCOUNT_JSON` (or `GOOGLE_SERVICE_ACCOUNT_JSON`) is configured. `/api/veie/status`, `/api/veie/admin/overview`, and the VEIE Admin Console now report `storageMode`, `keyringMode`, and explicit durability warnings whenever Vercel `/tmp` fallback is active.

3. **Firebase ID-Token Revocation, Audience & Error-Redaction Hardening**
   - **Risk**: Token verification checked expiry and email verification but did not enforce JWT `aud`, required `iat`/`exp`, or Firebase `validSince` revocation timestamps. Production error middleware could also return internal error strings on HTTP `500`.
   - **Fix**: Updated `verifyFirebaseAuthRequest` in `server.ts` to reject malformed tokens, validate `aud` against `virintern-a327c`, require numeric `iat` and `exp`, and reject revoked tokens issued before `acct.validSince`. Added per-user-aware sliding-window rate limiting (`veieRateLimiter`) across `/api/veie/*` routes and redacted internal `500` error messages when running in production.

4. **Razorpay Webhook Out-of-Order & Idempotency Safety**
   - **Risk**: Late `payment.captured` / `order.paid` events could re-grant access to an already refunded purchase, amount-mismatch events could overwrite a successful purchase with `failed`, and webhook deduplication relied only on local memory/disk.
   - **Fix**: Hardened `POST /api/razorpay/webhook` in `server.ts` to ignore late captures for `refunded` purchases, prevent mismatch events from overwriting `successful` purchases, emit a production warning when falling back from `RAZORPAY_WEBHOOK_SECRET` to `RAZORPAY_KEY_SECRET`, and check/persist event IDs in Firestore `razorpayWebhookEvents` when service-account persistence is enabled.

5. **Isolated Sandbox Runner Hardening**
   - **Risk**: The external runner allowed starting without `SANDBOX_RUNNER_TOKEN` in production, lacked checks for module-loader escape vectors, did not scrub plaintext `inputSeed` values from output excerpts, and accepted unvalidated runner URLs from the API client.
   - **Fix**: Updated `sandbox-runner/server.ts` to fail closed at startup in production when `SANDBOX_RUNNER_TOKEN` is unset, support `SANDBOX_RUNNER_HOST`, and expose `authRequired`, `nonRoot`, and `networkPolicy: 'none'` on `/health`. Updated `sandbox-runner/executor.ts` to block `process.mainModule`, `process.binding`, `process.dlopen`, `module.constructor`, `createRequire`, `/proc/self/environ`, and dynamic network imports, add `ulimit -f` / `ulimit -u` caps, and redact `request.inputSeed` values from output excerpts. Updated `src/veie/sandboxClient.ts` to validate `SANDBOX_RUNNER_URL` (blocking metadata IPs, embedded credentials, non-HTTPS remote URLs, and non-HTTPS URLs in production) and require `SANDBOX_RUNNER_TOKEN` in production.

6. **Student Code Integrity, Similarity & Viva Support**
   - **Fix**: Added `src/veie/integrityAnalysis.ts` to compute non-reversible n-gram shingle similarity fingerprints (never storing or exposing peer source code), contribution/code-quality metrics, sanitized AI-use disclosure records (`none`, `assisted`, `generated_and_edited`, `undisclosed`), and deterministic viva review prompts linked to submitted functions. Similarity flags are recorded in the VEIE audit trail.

7. **Firestore Security Rules Lockdown**
   - **Fix**: Added explicit `allow read, write: if false;` rules in `firestore.rules` for `veieAssessments_private`, `veieHiddenCommitments`, `veieKeyring`, and `razorpayWebhookEvents` so clients cannot read hidden tests/seeds or forge credentials/webhook deduplication state.

8. **Transitive Dependency Note**
   - Prior `bun audit` surfaced two advisories inside Firebase's transitive dependency `@grpc/grpc-js@1.9.16` (`GHSA-m9gg-hp2v-232j` high, `GHSA-f596-whhp-79r4` low). No breaking Firebase major override was applied; monitor upstream Firebase SDK releases to update cleanly.

## PoC Verification

- **Tampering check (student custom tests/rubric)**: Verified via `src/utils/veie.test.ts` that a student sending `testCases` and `rubricRequirements` to `POST /api/veie/evaluate` receives HTTP `403`, while submitting against an admin-published `assessmentId` succeeds and binds `assessmentId` + `assessmentVersion` into the signed credential.
- **Hidden test confidentiality**: Verified via `src/utils/platformUpgrade.test.ts` that `toPublicAssessmentSummary()` strips `sourceTemplate`, seed placeholders, and hidden test bodies while retaining `hiddenTestCount`.
- **Sandbox SSRF, escape & seed-leak checks**: Verified via `src/utils/platformUpgrade.test.ts` that metadata URLs, embedded credentials, remote `http://` URLs, and production non-HTTPS URLs are rejected; `process.binding(...)` is blocked; and a canary `inputSeed` echoed to stdout is replaced with `[REDACTED_SEED]`.
- **Code similarity & viva checks**: Verified via `src/utils/platformUpgrade.test.ts` that near-identical submissions trigger `flaggedForReview: true` with viva prompts while preserving peer privacy.
- **Auth revocation & webhook guards**: Verified `server.ts` enforces `aud`, numeric `iat`/`exp`, `validSince` revocation checks, out-of-order Razorpay webhook guards, and Firestore deny-all rules via `src/utils/platformUpgrade.test.ts` and `src/utils/shortlistAndNotificationSync.test.ts` (updated synthetic test JWTs to include realistic `iat` and `aud` claims).

## Testing Report

Actually executed commands and results:
- `npx tsx --test src/utils/platformUpgrade.test.ts src/utils/veie.test.ts ...` (15 test files, 77 tests): initial run **74 passed, 3 failed** (solely in `shortlistAndNotificationSync.test.ts` because its mock JWTs lacked `iat`/`aud`). After updating those mock JWTs:
- `npx tsx --test src/utils/shortlistAndNotificationSync.test.ts`: **4 passed, 0 failed**.
  - Total across those 15 test files: **77 passed, 0 failed** (`platformUpgrade.test.ts` 5/5, `veie.test.ts` 6/6, `shortlistAndNotificationSync.test.ts` 4/4, `razorpayUtils.test.ts`, `legalRoutes.test.ts`, `storeRoutingAndSync.test.ts`, `storeSecurity.test.ts`, `emailVerification.test.ts`, `companyVerification.test.ts`, `documentSystem.test.ts`, `opportunitiesApplications.test.ts`, `pricingUtils.test.ts`, `adminProductAuth.test.ts`, `googleDriveDelivery.test.ts`, `resilientLazy.test.ts`).
- `npm run build` (`vite build && node scripts/build-api.mjs`): **passed** (`api/index.mjs` 507.9 KB, zero `.ts`/Vite imports).
- Not tested against live external services in this sandboxed container: live Razorpay production charge/webhook delivery, live Firebase project deployment (`firebase deploy --only firestore:rules`), and external HTTPS-hosted `sandbox-runner` container deployment.

## Deliverables

- Upgraded source code preserved in place (Firebase, Razorpay, Vercel, Store, portals, Gemini, logo, footer, legal routes all retained).
- Updated `.env.example` (zero secrets).
- `docs/PRODUCTION_DEPLOYMENT_AND_MIGRATION.md` (installation, Firebase rules & migration, Razorpay webhook setup, Vercel deployment, isolated sandbox container guide, and manual config checklist).
- Clean source archive generated at `/tmp/virintern-upgraded.zip` (excludes `node_modules`, `dist`, `.env`, `.git`, `.aistudio`, `.data`).
