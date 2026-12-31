# VirIntern Multi-Provider AI Evaluation — Deployment, Scaling & Rollback Guide

## 1. Architecture Overview (Zero-Paid-API-Usage-First)
- **Primary Provider**: Google Gemini (`@google/genai >= 2.4.0`, `ai.interactions.create`, `store: false`, free-tier models only: `gemini-helium`, `gemini-3.5-flash-lite`).
- **First Fallback**: Groq Cloud (`GROQ_API_KEY`, OpenAI-compatible REST).
- **Additional Fallback**: OpenRouter (`OPENROUTER_API_KEY`, hard-enforced `:free` model suffix under Strict Free-Only Mode).
- **OpenAI**: **Hard-disabled** (`hardDisabled: true`, `enabled: false`) under Strict Free-Only Mode. Never called.
- **OmniRouter**: **Disabled & configurable** pending official API-compatible HTTPS base URL, auth method, and verified free model IDs.
- **Sandbox Execution**: Disabled by default (`sandboxExecutionEnabled: false`). AI/evidence-only evaluation; untrusted student code NEVER executes inside Express, Vercel, or Firebase Functions.

## 2. Deployment Compatibility
### Option A: Express / Vercel Deployment (Works Today on Firebase Spark Plan)
- Uses the durable Firestore REST queue adapter (`FIREBASE_SERVICE_ACCOUNT_JSON`).
- When `FIREBASE_SERVICE_ACCOUNT_JSON` is not set in local dev, safely falls back to `local_ephemeral` storage.
- Admins can process batches on demand from **Admin Portal → AI Control Center**, or an external cron/scheduler can invoke the authenticated internal endpoint with `VIRINTERN_INTERNAL_WORKER_TOKEN`.

### Option B: Firebase Functions v2 Deployment (Requires Blaze Plan)
The ready-to-deploy blueprint lives in `/functions/`:
1. Upgrade the Firebase project (`virintern-a327c`) to the **Blaze plan** (pay-as-you-go with free tier allowance; set a strict **$0–$5 budget alert** in Google Cloud Billing).
2. Store API secrets in **Google Secret Manager** (never commit keys):
   ```bash
   firebase functions:secrets:set GEMINI_API_KEY
   firebase functions:secrets:set GROQ_API_KEY
   firebase functions:secrets:set OPENROUTER_API_KEY
   firebase functions:secrets:set VIRINTERN_INTERNAL_WORKER_TOKEN
   ```
3. Create the Firestore composite index for `ai_evaluation_jobs`:
   - Collection ID: `ai_evaluation_jobs`
   - Fields: `status` (Ascending), `nextAttemptAt` (Ascending)
4. Deploy rules and functions explicitly when ready:
   ```bash
   firebase deploy --only firestore:rules
   cd functions && npm install && npm run build && firebase deploy --only functions
   ```

## 3. Environment Variables (Server-Side Only)
| Variable | Required | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | Yes (Primary) | Google Gemini free-tier API key |
| `GROQ_API_KEY` | Optional (Fallback 1) | Groq free-tier API key |
| `OPENROUTER_API_KEY` | Optional (Fallback 2) | OpenRouter API key (`:free` models only) |
| `OPENAI_API_KEY` | Disabled | Never used under Strict Free-Only Mode |
| `OMNIROUTER_API_KEY` | Optional (Disabled) | Future verified OmniRouter key |
| `OMNIROUTER_BASE_URL` | Optional (Disabled) | Validated public HTTPS base URL (SSRF-guarded) |
| `VIRINTERN_INTERNAL_WORKER_TOKEN` | Optional | Bearer token for scheduled internal worker triggers |

## 4. Free-Tier Capacity Honesty Check (5,000 Submissions/Day)
- Free-tier quotas change without notice by providers.
- Typical combined baseline (example defaults): Gemini free (~1,200/day) + Groq free (~1,000/day) + OpenRouter `:free` (~200/day) = **~2,400/day** before throttling.
- Our infrastructure safely handles 5,000/day spikes via:
  1. **Deterministic empty-submission pre-filter** (0 AI calls).
  2. **Content-hash evaluation cache** (0 duplicate AI calls).
  3. **Atomic idempotency keys** (0 duplicate jobs).
  4. **Automatic failover** across verified free providers.
  5. **Circuit breakers + exponential backoff + automatic `PAUSED` state** (0 paid fallback spend; remaining backlog drains when daily quotas reset or admins review manually).

## 5. Rollback Procedure
1. **Instant Kill Switch (0 deploy)**: Open **Admin Portal → AI Control Center** and toggle **Global AI Evaluation** OFF. New jobs pause safely without breaking student submissions or manual admin grading.
2. **Queue Pause**: Click **Pause Queue** to stop draining while preserving all pending jobs.
3. **Rule / Backend Rollback**: Existing Store, Razorpay, Auth, Student Portal, and Manual Admin Review flows are untouched; reverting `/src/server/ai/*` and removing the non-blocking enqueue call restores prior behavior cleanly.
