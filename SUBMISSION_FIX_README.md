# VirIntern Task Submission Fix

## What changed
- Task submissions now use the authenticated Firebase client to write directly to Firestore. The browser no longer treats the Express `/api/evaluations/submit-and-evaluate` route as a production persistence path for the Vercel static deployment.
- The Firestore write sends only fields allowed by the current `firestore.rules` submission schema.
- A submission is reported as queued only after Firestore acknowledges the write.
- If Firestore rejects the write or the user session does not match the submitting UID, optimistic local submission cache entries are rolled back and the UI receives the actual Firestore error code/message.
- Existing student roster code and admin review workflow were not intentionally changed.

## Deploy
1. Extract this ZIP and deploy the project to Vercel from the updated source.
2. Confirm Vercel environment variables point to Firebase project `virintern-daa89`.
3. Publish the project's `firestore.rules` to Firebase Console > Firestore Database > Rules.
4. Sign out and sign in again before testing.
5. Submit one test task, then verify a document appears in Firestore > `submissions` before testing the Admin Verification Queue.

## Important
Do not open Firestore rules to public access. If the new UI error contains `permission-denied`, the deployed rules or Firebase auth identity still need correction. If it contains `invalid-argument`, inspect the field/schema validation or document size. The app now surfaces that detail instead of showing a misleading queued state.
