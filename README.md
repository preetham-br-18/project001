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
2. Configure environment variables in `.env.local` (or hosting Environment Variables / Secrets):
   - **Cashfree Payments (Server-Side)**:
     - `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV`
   - **Gemini & Firebase**:
     - `GEMINI_API_KEY`, `VITE_FIREBASE_*` (see `.env.example`)
3. Run the app:
   `npm run dev`

