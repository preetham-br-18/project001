/**
 * Professional VirIntern-branded email templates (HTML + plain-text).
 *
 * NOTE: Firebase's default auth email sender address is controlled in the
 * Firebase Console (Authentication -> Templates -> SMTP settings). These
 * templates provide the exact VirIntern brand design, subject lines,
 * welcome copy, clear verification instructions, logo, and support contact
 * (VirIntern.in@gmail.com) for Firebase Console templates and any optional
 * server-side custom SMTP provider. Never put SMTP passwords or API keys
 * in frontend code.
 */

export const VIRINTERN_EMAIL_CONFIG = {
  senderDisplayName: 'VirIntern',
  recommendedCustomFromAddress: 'noreply@virintern.com',
  supportEmail: 'VirIntern.in@gmail.com',
  websiteUrl: 'https://virintern.vercel.app',
  logoUrl: 'https://virintern.vercel.app/favicon.png',
  brandPrimaryColor: '#0A66C2',
  brandLightBg: '#F0F7FF',
} as const;

export interface RenderedEmailTemplate {
  senderName: string;
  replyTo: string;
  subject: string;
  html: string;
  text: string;
}

export function escapeEmailHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHttpsUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed === '%LINK%') return '%LINK%'; // Firebase Auth template placeholder
  return VIRINTERN_EMAIL_CONFIG.websiteUrl;
}

function wrapVirInternLayout(params: {
  preheader: string;
  heading: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footnoteHtml?: string;
}): string {
  const safePreheader = escapeEmailHtml(params.preheader);
  const safeHeading = escapeEmailHtml(params.heading);
  const safeCtaUrl = params.ctaUrl ? sanitizeHttpsUrl(params.ctaUrl) : '';
  const safeCtaLabel = params.ctaLabel ? escapeEmailHtml(params.ctaLabel) : '';
  const logoUrl = VIRINTERN_EMAIL_CONFIG.logoUrl;
  const supportEmail = VIRINTERN_EMAIL_CONFIG.supportEmail;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeHeading}</title>
</head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#0F172A;">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0;">${safePreheader}</span>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F1F5F9;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background-color:#0A66C2;padding:24px 32px;text-align:left;">
              <table role="presentation" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;padding-right:12px;">
                    <img src="${logoUrl}" alt="VirIntern" width="36" height="36" style="display:block;border-radius:8px;background-color:#FFFFFF;padding:2px;" />
                  </td>
                  <td style="vertical-align:middle;">
                    <span style="font-size:20px;font-weight:700;color:#FFFFFF;letter-spacing:-0.02em;">VirIntern</span>
                    <div style="font-size:12px;color:#DBEAFE;margin-top:2px;">Virtual Internships &amp; Verified Skills</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:700;color:#0F172A;">${safeHeading}</h1>
              <div style="font-size:15px;line-height:1.65;color:#334155;">
                ${params.bodyHtml}
              </div>
              ${
                safeCtaUrl && safeCtaLabel
                  ? `<div style="margin:28px 0;">
                      <a href="${safeCtaUrl}" style="display:inline-block;background-color:#0A66C2;color:#FFFFFF;text-decoration:none;font-size:15px;font-weight:600;padding:13px 28px;border-radius:10px;">
                        ${safeCtaLabel}
                      </a>
                    </div>
                    <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#64748B;">
                      If the button does not work, copy and paste this link into your browser:<br />
                      <a href="${safeCtaUrl}" style="color:#0A66C2;word-break:break-all;">${escapeEmailHtml(safeCtaUrl)}</a>
                    </p>`
                  : ''
              }
              ${
                params.footnoteHtml
                  ? `<div style="margin-top:24px;padding-top:16px;border-top:1px solid #E2E8F0;font-size:13px;line-height:1.55;color:#64748B;">${params.footnoteHtml}</div>`
                  : ''
              }
            </td>
          </tr>
          <tr>
            <td style="background-color:#F8FAFC;border-top:1px solid #E2E8F0;padding:20px 32px;font-size:12px;line-height:1.6;color:#64748B;">
              <p style="margin:0 0 6px;">Need help? Contact us at <a href="mailto:${supportEmail}" style="color:#0A66C2;text-decoration:none;font-weight:600;">${supportEmail}</a></p>
              <p style="margin:0;">&copy; ${new Date().getFullYear()} VirIntern &middot; <a href="${VIRINTERN_EMAIL_CONFIG.websiteUrl}" style="color:#64748B;text-decoration:none;">virintern.vercel.app</a></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Generates the VirIntern welcome & email verification email.
 * Pass `verificationLink: '%LINK%'` when exporting for Firebase Auth Console template settings.
 */
export function buildVerificationEmailTemplate(params: {
  recipientName?: string;
  recipientEmail?: string;
  verificationLink: string;
}): RenderedEmailTemplate {
  const rawName = params.recipientName?.trim() || 'there';
  const emailLabel = params.recipientEmail ? escapeEmailHtml(params.recipientEmail) : 'your email address';
  const link = sanitizeHttpsUrl(params.verificationLink);

  const subject = 'Welcome to VirIntern — Verify your email address';
  const html = wrapVirInternLayout({
    preheader: 'Confirm your email address to activate your VirIntern account and start your internship.',
    heading: `Welcome to VirIntern, ${rawName}!`,
    bodyHtml: `
      <p style="margin:0 0 14px;">Thank you for creating your account on <strong>VirIntern</strong>. You are one quick step away from accessing your personalized internship dashboard, milestone projects, and verified credentials.</p>
      <p style="margin:0 0 14px;">Please verify <strong>${emailLabel}</strong> using the button below to activate your account:</p>
      <ul style="margin:0 0 8px;padding-left:20px;color:#334155;">
        <li style="margin-bottom:6px;">Click <strong>Verify Email Address</strong> below.</li>
        <li style="margin-bottom:6px;">Return to VirIntern and sign in to access your dashboard.</li>
        <li>Your account stays protected until your email address is confirmed.</li>
      </ul>
    `,
    ctaLabel: 'Verify Email Address',
    ctaUrl: link,
    footnoteHtml:
      'If you did not create a VirIntern account, you can safely ignore this email—no account will be activated without verification.',
  });

  const text = [
    `Welcome to VirIntern, ${params.recipientName?.trim() || 'there'}!`,
    '',
    'Thank you for registering with VirIntern.',
    `Please verify your email address (${params.recipientEmail || 'your email'}) to activate your account and access your dashboard:`,
    link,
    '',
    'If you did not sign up for VirIntern, you can safely ignore this email.',
    '',
    `Support: ${VIRINTERN_EMAIL_CONFIG.supportEmail}`,
    VIRINTERN_EMAIL_CONFIG.websiteUrl,
  ].join('\n');

  return {
    senderName: VIRINTERN_EMAIL_CONFIG.senderDisplayName,
    replyTo: VIRINTERN_EMAIL_CONFIG.supportEmail,
    subject,
    html,
    text,
  };
}

/**
 * Generates the Career Kit Unlocked congratulatory email triggered after verified Task 5 completion.
 */
export function buildCareerKitUnlockedEmailTemplate(params: {
  recipientName?: string;
  domainName?: string;
  priceInr?: number;
  dashboardUrl?: string;
}): RenderedEmailTemplate {
  const displayName = escapeEmailHtml(params.recipientName?.trim() || 'Intern');
  const domain = escapeEmailHtml(params.domainName?.trim() || 'your internship');
  const price = Number(params.priceInr || 99);
  const url = sanitizeHttpsUrl(params.dashboardUrl || `${VIRINTERN_EMAIL_CONFIG.websiteUrl}/?tab=career`);

  const subject = 'Congratulations! Your VirIntern Career Kit (₹99) is Unlocked';
  const html = wrapVirInternLayout({
    preheader: 'You completed all 5 verified tasks! Your ₹99 Career Kit is now unlocked.',
    heading: 'Congratulations! Your Career Kit is Unlocked!',
    bodyHtml: `
      <p style="margin:0 0 14px;">Hi ${displayName}, amazing work! You have successfully completed and passed verification for all 5 milestone tasks in <strong>${domain}</strong>.</p>
      <p style="margin:0 0 14px;">Your exclusive <strong>VirIntern Career Kit</strong> is now unlocked at just <strong>₹${price}</strong>:</p>
      <ul style="margin:0 0 8px;padding-left:20px;color:#334155;">
        <li style="margin-bottom:6px;">Official Completion &amp; Appreciation Certificates with QR verification</li>
        <li style="margin-bottom:6px;">Curated Interview Preparation Bank &amp; Career Resources</li>
        <li>Priority visibility across verified partner recruiters</li>
      </ul>
    `,
    ctaLabel: `View Career Kit — ₹${price}`,
    ctaUrl: url,
    footnoteHtml:
      'You can access your unlocked Career Kit offer anytime from your VirIntern Student Dashboard.',
  });

  const text = [
    `Congratulations ${params.recipientName?.trim() || 'Intern'}!`,
    '',
    `You completed all 5 verified tasks in ${params.domainName || 'your internship'}.`,
    `Your VirIntern Career Kit (₹${price}) is now unlocked!`,
    `Open your dashboard to view benefits and complete checkout: ${url}`,
    '',
    `Support: ${VIRINTERN_EMAIL_CONFIG.supportEmail}`,
  ].join('\n');

  return {
    senderName: VIRINTERN_EMAIL_CONFIG.senderDisplayName,
    replyTo: VIRINTERN_EMAIL_CONFIG.supportEmail,
    subject,
    html,
    text,
  };
}
