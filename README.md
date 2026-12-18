<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/678d1ac6-83b0-4db1-8af0-3463b6f3b55b

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Configure environment variables in `.env` (or Vercel Project Environment Variables):
   - **Razorpay Payments (Server-Side)**:
     - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_ENV=LIVE` (plus optional `RAZORPAY_WEBHOOK_SECRET`)
   - **Firebase & Optional Integrations**:
     - `VITE_FIREBASE_*` overrides (defaults preconfigured for `virintern-a327c`), plus optional `FIREBASE_SERVICE_ACCOUNT_JSON`, `GEMINI_API_KEY`, and optional VEIE/Sandbox vars (`SANDBOX_RUNNER_URL`, `SANDBOX_RUNNER_TOKEN` — see `.env.example`)
3. Run the app:
   `npm run dev`

