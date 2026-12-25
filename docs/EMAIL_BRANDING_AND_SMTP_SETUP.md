# VirIntern Email Branding & Custom SMTP Setup Guide

VirIntern's frontend and backend email templates are styled with the official **VirIntern** brand, logo, welcome copy, clear verification instructions, and support email (`VirIntern.in@gmail.com`).

## Important Distinction: Sender Display Name vs. Sender Address

- **Sender display name (`VirIntern`)**: Controlled in **Firebase Console → Authentication → Templates**. Changing the "From name" changes what recipients see (e.g., `VirIntern <noreply@virintern-a327c.firebaseapp.com>`).
- **Sender email address (`noreply@virintern.com`)**: Firebase's default address (`noreply@<project-id>.firebaseapp.com`) **cannot** be changed by frontend React code. To send from a custom domain like `noreply@virintern.com`, you must configure **Custom SMTP** in Firebase Console with DNS verification (SPF, DKIM, DMARC).

## 1. Update Firebase Auth Email Verification Template (No Custom SMTP Required)

1. Open [Firebase Console](https://console.firebase.google.com/) and select project **`virintern-a327c`**.
2. Go to **Authentication → Templates → Email address verification**.
3. Click the **Edit (pencil)** icon and set:
   - **Sender name**: `VirIntern`
   - **Reply-to**: `VirIntern.in@gmail.com`
   - **Subject**: `Welcome to VirIntern — Verify your email address`
   - **Message**: Paste the HTML template returned by admin endpoint `GET /api/email-templates/verification` (or generated from `src/utils/emailTemplates.ts` with `verificationLink: '%LINK%'`). Keep `%LINK%` intact so Firebase inserts the secure single-use verification link.
4. Click **Save**.
5. Repeat for **Password reset** if desired.

## 2. Optional Custom Domain Sender (`noreply@virintern.com`) via SMTP

To replace `noreply@virintern-a327c.firebaseapp.com` with `noreply@virintern.com`:

1. Choose an email delivery provider (e.g., **Resend**, **Brevo**, **Amazon SES**, **Postmark**, or **Google Workspace SMTP**).
2. Add and verify your domain (`virintern.com`) with the provider's DNS records:
   - **SPF** (`TXT` record authorizing the provider)
   - **DKIM** (`TXT` or `CNAME` records from the provider)
   - **DMARC** (`TXT` record at `_dmarc.virintern.com`, e.g., `v=DMARC1; p=quarantine; rua=mailto:VirIntern.in@gmail.com`)
3. Create SMTP credentials in the provider dashboard (never place SMTP passwords or API keys in `VITE_*` variables or frontend code!).
4. In Firebase Console → **Authentication → Templates → SMTP settings**, enable **Custom SMTP** and enter:
   - **Sender address**: `noreply@virintern.com`
   - **Sender name**: `VirIntern`
   - **SMTP server host / port** (typically `587` TLS)
   - **SMTP username / password**
5. Save and send a test registration email from `https://virintern.vercel.app` to confirm:
   - Inbox shows **VirIntern** (`noreply@virintern.com`)
   - Subject reads `Welcome to VirIntern — Verify your email address`
   - Clicking **Verify Email Address** activates the account and returns to VirIntern.

## 3. Authorized Domains Check

Ensure both of the following are listed under **Firebase Console → Authentication → Settings → Authorized domains**:
- `virintern.vercel.app`
- Any custom production domain (e.g., `virintern.com`)
- `localhost` (for local testing)
