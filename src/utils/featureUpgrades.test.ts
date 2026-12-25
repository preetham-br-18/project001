import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  VIRINTERN_EMAIL_CONFIG,
  buildCareerKitUnlockedEmailTemplate,
  buildVerificationEmailTemplate,
  escapeEmailHtml,
} from './emailTemplates.ts';
import {
  TASK_DEADLINE_DAYS,
  buildServerTaskSchedule,
  computeTaskDueDateIso,
  evaluateTaskDeadlineStatus,
  getTaskDeadlineDays,
  isCareerKitProduct,
  isCareerKitUnlockedFromRecords,
} from './taskDeadlines.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

test('emailTemplates: brand configuration and escaping protect HTML safely', () => {
  assert.equal(VIRINTERN_EMAIL_CONFIG.senderDisplayName, 'VirIntern');
  assert.equal(VIRINTERN_EMAIL_CONFIG.supportEmail, 'VirIntern.in@gmail.com');
  assert.match(VIRINTERN_EMAIL_CONFIG.logoUrl, /^https:\/\/virintern\.vercel\.app\//);
  assert.equal(escapeEmailHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
});

test('emailTemplates: verification email includes logo, subject, %LINK%, VirIntern branding, and support email', () => {
  const tpl = buildVerificationEmailTemplate({
    recipientName: 'Aarav <Sharma>',
    recipientEmail: 'aarav@example.com',
    verificationLink: '%LINK%',
  });
  assert.match(tpl.subject, /VirIntern/i);
  assert.match(tpl.html, /VirIntern\.in@gmail\.com/);
  assert.match(tpl.html, /%LINK%/);
  assert.match(tpl.html, /https:\/\/virintern\.vercel\.app\//);
  assert.doesNotMatch(tpl.html, /<script>/i);
  assert.match(tpl.html, /Aarav &lt;Sharma&gt;/);
  assert.match(tpl.text, /%LINK%/);
  assert.match(tpl.text, /VirIntern\.in@gmail\.com/);
  // Never leak secrets or SMTP credentials into templates
  assert.doesNotMatch(tpl.html + tpl.text, /SMTP_PASS|API_KEY|SECRET_KEY/i);
});

test('emailTemplates: Career Kit unlocked email highlights ₹99 and VirIntern support', () => {
  const tpl = buildCareerKitUnlockedEmailTemplate({
    recipientName: 'Priya',
    domainName: 'Web Development',
    priceInr: 99,
  });
  assert.match(tpl.subject, /Career Kit/i);
  assert.match(tpl.html, /₹99|99/);
  assert.match(tpl.html, /Web Development/);
  assert.match(tpl.html, /VirIntern\.in@gmail\.com/);
  assert.match(tpl.text, /99/);
});

test('taskDeadlines: Task 1 is 2 days and Tasks 2-5 are 7 days each independently', () => {
  assert.equal(TASK_DEADLINE_DAYS[1], 2);
  assert.equal(TASK_DEADLINE_DAYS[2], 7);
  assert.equal(TASK_DEADLINE_DAYS[3], 7);
  assert.equal(TASK_DEADLINE_DAYS[4], 7);
  assert.equal(TASK_DEADLINE_DAYS[5], 7);

  assert.equal(getTaskDeadlineDays(1), 2);
  assert.equal(getTaskDeadlineDays(2), 7);
  assert.equal(getTaskDeadlineDays(5), 7);

  const startIso = '2026-10-01T00:00:00.000Z';
  const task1Due = computeTaskDueDateIso(1, startIso);
  assert.equal(Date.parse(task1Due) - Date.parse(startIso), 2 * DAY_MS);

  const task2StartIso = '2026-10-05T12:00:00.000Z';
  const task2Due = computeTaskDueDateIso(2, task2StartIso);
  assert.equal(Date.parse(task2Due) - Date.parse(task2StartIso), 7 * DAY_MS);

  const schedule = buildServerTaskSchedule({
    internshipStartDate: startIso,
    completedTasks: [1],
    taskApprovedAt: { '1': task2StartIso },
    nowIso: '2026-10-06T00:00:00.000Z',
  });
  assert.equal(schedule[1].dueAt, '2026-10-03T00:00:00.000Z');
  assert.equal(schedule[2].assignedAt, task2StartIso);
  assert.equal(schedule[2].dueAt, '2026-10-12T12:00:00.000Z');
  assert.equal(schedule[3].assignedAt, null);
  assert.equal(schedule[3].dueAt, null);
});

test('taskDeadlines: evaluates active, due_soon, overdue, submitted, completed, and locked accurately', () => {
  const startIso = '2026-10-01T00:00:00.000Z';
  const entry = {
    taskNumber: 1 as const,
    durationDays: 2,
    assignedAt: startIso,
    dueAt: computeTaskDueDateIso(1, startIso),
  };

  const active = evaluateTaskDeadlineStatus({
    entry,
    serverNowMs: Date.parse('2026-10-01T12:00:00.000Z'),
    isCompleted: false,
    isSubmitted: false,
    isUnlocked: true,
  });
  assert.equal(active.status, 'active');
  assert.equal(active.isOverdue, false);
  assert.equal(active.isApproaching, false);

  const dueSoon = evaluateTaskDeadlineStatus({
    entry,
    serverNowMs: Date.parse(entry.dueAt) - 10 * HOUR_MS,
    isCompleted: false,
    isSubmitted: false,
    isUnlocked: true,
  });
  assert.equal(dueSoon.status, 'due_soon');
  assert.equal(dueSoon.isApproaching, true);

  const overdue = evaluateTaskDeadlineStatus({
    entry,
    serverNowMs: Date.parse(entry.dueAt) + 5 * HOUR_MS,
    isCompleted: false,
    isSubmitted: false,
    isUnlocked: true,
  });
  assert.equal(overdue.status, 'overdue');
  assert.equal(overdue.isOverdue, true);
  // Overdue tasks must never auto-complete
  assert.notEqual(overdue.status, 'completed');
  assert.match(overdue.remainingLabel, /^Overdue by/);

  const submitted = evaluateTaskDeadlineStatus({
    entry,
    serverNowMs: Date.parse(entry.dueAt) + 5 * HOUR_MS,
    isCompleted: false,
    isSubmitted: true,
    isUnlocked: true,
  });
  assert.equal(submitted.status, 'submitted');
  assert.equal(submitted.isOverdue, false);

  const completed = evaluateTaskDeadlineStatus({
    entry,
    serverNowMs: Date.parse(entry.dueAt) + 5 * HOUR_MS,
    isCompleted: true,
    isSubmitted: false,
    isUnlocked: true,
  });
  assert.equal(completed.status, 'completed');

  const locked = evaluateTaskDeadlineStatus({
    entry: { taskNumber: 2, durationDays: 7, assignedAt: null, dueAt: null },
    serverNowMs: Date.parse(startIso),
    isCompleted: false,
    isSubmitted: false,
    isUnlocked: false,
  });
  assert.equal(locked.status, 'locked');
  assert.equal(locked.isLocked, true);
});

test('careerKit: locked until Task 5 is verified/approved — NEVER unlocked on submission alone', () => {
  const lockedEarly = isCareerKitUnlockedFromRecords({
    internship: { completedTasks: [1, 2, 3], progress: 60 },
    submissions: [],
    user: {},
  });
  assert.equal(lockedEarly.unlocked, false);
  assert.equal(lockedEarly.completedCount, 3);
  assert.equal(lockedEarly.reason, 'Complete all 5 internship tasks to unlock your Career Kit.');

  const task5SubmittedOnly = isCareerKitUnlockedFromRecords({
    internship: { completedTasks: [1, 2, 3, 4], progress: 80 },
    submissions: [{ taskNumber: 5, status: 'submitted' }],
    user: {},
  });
  assert.equal(task5SubmittedOnly.unlocked, false);
  assert.equal(task5SubmittedOnly.task5SubmittedOnly, true);
  assert.equal(task5SubmittedOnly.task5Approved, false);

  const task5Approved = isCareerKitUnlockedFromRecords({
    internship: { completedTasks: [1, 2, 3, 4, 5], progress: 100 },
    submissions: [{ taskNumber: 5, status: 'approved' }],
    user: {},
  });
  assert.equal(task5Approved.unlocked, true);
  assert.equal(task5Approved.task5Approved, true);
  assert.equal(task5Approved.completedCount, 5);
});

test('careerKit: product classifier separates Career Kit from Store items', () => {
  assert.equal(
    isCareerKitProduct({ id: 'career-kit-99', name: 'VirIntern Career Kit', catalogScope: 'career_kit' }),
    true
  );
  assert.equal(
    isCareerKitProduct({ id: 'resume-pack', name: 'ATS Resume Pack', catalogScope: 'store' }),
    false
  );
  assert.equal(
    isCareerKitProduct({ id: 'kit', name: 'Internship Career Kit Package' }),
    true
  );
});

test('backend & Firestore security rules enforce Career Kit lock and immutable deadlines', () => {
  const root = process.cwd();
  const serverSource = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
  const rulesSource = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');

  // Server endpoints exist
  assert.match(serverSource, /app\.get\('\/api\/server-time'/);
  assert.match(serverSource, /app\.get\('\/api\/email-templates\/verification',\s*requireAdmin/);
  assert.match(serverSource, /app\.get\('\/api\/career-kit\/status',\s*requireAuth/);
  assert.match(serverSource, /app\.post\('\/api\/career-kit\/popup-seen',\s*requireAuth/);

  // Razorpay order creation returns 403 when Career Kit is locked
  assert.match(serverSource, /CAREER_KIT_LOCKED/);
  assert.match(serverSource, /Complete all 5 internship tasks to unlock your Career Kit\./);

  // Firestore rules allow popup-seen flag but forbid students mutating unlock or deadlines
  assert.match(rulesSource, /'careerKitPopupSeen'/);
  assert.match(rulesSource, /'careerKitUnlocked'/);
  assert.match(rulesSource, /'taskDueAt'/);
  // Ensure internship student self-update rule does NOT allow editing endDate or taskDueAt
  const internshipUpdateBlock = rulesSource.match(/match \/internships\/\{internshipId\}[\s\S]*?allow delete:/);
  assert.ok(internshipUpdateBlock, 'internship rules block should exist');
  assert.doesNotMatch(
    internshipUpdateBlock[0].split('hasOnly([')[1]?.split('])')[0] || '',
    /'endDate'|'taskDueAt'|'taskAssignedAt'|'careerKitUnlocked'/
  );
});
