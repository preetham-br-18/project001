import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  SUBMISSION_SUCCESS_MESSAGE,
  computePercentage,
  getEvaluationSourceBadge,
  getEvaluationStatusMeta,
  isEligibleForLeaderboard,
  isEvaluationPublished,
  resolveEvaluationSource,
  sanitizeSubmissionForStudent,
  validateManualMarks,
  validateMaxMarks,
} from './manualEvaluation.ts';

test('validateManualMarks rejects negative, over-max, NaN, and empty marks', () => {
  assert.equal(validateManualMarks(-1, 100).valid, false);
  assert.equal(validateManualMarks(101, 100).valid, false);
  assert.equal(validateManualMarks(51, 50).valid, false);
  assert.equal(validateManualMarks('abc', 100).valid, false);
  assert.equal(validateManualMarks('', 100).valid, false);
  assert.equal(validateManualMarks(null, 100).valid, false);
  assert.equal(validateManualMarks(Number.NaN, 100).valid, false);
  assert.equal(validateMaxMarks(0).valid, false);
  assert.equal(validateMaxMarks(-10).valid, false);
  assert.equal(validateMaxMarks(1500).valid, false);
});

test('validateManualMarks accepts valid marks and computes percentage accurately', () => {
  const full = validateManualMarks(100, 100);
  assert.equal(full.valid, true);
  assert.equal(full.marks, 100);
  assert.equal(full.maxMarks, 100);
  assert.equal(full.percentage, 100);

  const custom = validateManualMarks(37.5, 50);
  assert.equal(custom.valid, true);
  assert.equal(custom.marks, 37.5);
  assert.equal(custom.maxMarks, 50);
  assert.equal(custom.percentage, 75);

  const zero = validateManualMarks(0, 100);
  assert.equal(zero.valid, true);
  assert.equal(zero.percentage, 0);

  assert.equal(computePercentage(42, 60), 70);
  assert.equal(computePercentage(120, 100), 100);
  assert.equal(computePercentage(-5, 100), 0);
});

test('unpublished drafts, under_review, and pending_review never expose marks or feedback to students', () => {
  const draftSub = {
    id: 'sub_draft_1',
    userId: 'student_1',
    taskNumber: 2,
    status: 'under_review',
    isPublished: false,
    marksAwarded: 88,
    rubricScore: 88,
    maxMarks: 100,
    percentage: 88,
    adminFeedback: 'Draft public feedback',
    revisionInstructions: 'Draft instructions',
    privateAdminNotes: 'STRICTLY PRIVATE INTERNAL NOTE',
    draftMarks: 91,
    draftMaxMarks: 100,
    draftFeedback: 'Hidden draft feedback',
    draftRevisionInstructions: 'Hidden revision note',
    evaluationHistory: [{ id: 'eh_1', evaluatorName: 'Admin' }],
  };

  assert.equal(isEvaluationPublished(draftSub), false);
  const studentView = sanitizeSubmissionForStudent(draftSub);
  assert.equal(studentView.isPublished, false);
  assert.equal(studentView.marksAwarded, undefined);
  assert.equal(studentView.rubricScore, undefined);
  assert.equal(studentView.percentage, undefined);
  assert.equal(studentView.adminFeedback, undefined);
  assert.equal(studentView.revisionInstructions, undefined);
  assert.equal(studentView.privateAdminNotes, undefined);
  assert.equal(studentView.draftMarks, undefined);
  assert.equal(studentView.draftFeedback, undefined);
  assert.equal(studentView.evaluationHistory, undefined);
});

test('published evaluations expose student results while ALWAYS stripping privateAdminNotes', () => {
  const publishedSub = {
    id: 'sub_pub_1',
    userId: 'student_1',
    taskNumber: 3,
    status: 'approved',
    isPublished: true,
    isManuallyVerified: true,
    evaluationSource: 'manual' as const,
    marksAwarded: 44,
    maxMarks: 50,
    percentage: 88,
    rubricScore: 88,
    adminFeedback: 'Strong architecture and clean documentation.',
    privateAdminNotes: 'Verify GitHub commit history again next sprint.',
    draftMarks: 40,
    evaluationHistory: [{ id: 'eh_2', evaluatorName: 'Evaluator A' }],
  };

  assert.equal(isEvaluationPublished(publishedSub), true);
  const studentView = sanitizeSubmissionForStudent(publishedSub);
  assert.equal(studentView.isPublished, true);
  assert.equal(studentView.evaluationSource, 'manual');
  assert.equal(studentView.marksAwarded, 44);
  assert.equal(studentView.maxMarks, 50);
  assert.equal(studentView.percentage, 88);
  assert.equal(studentView.adminFeedback, 'Strong architecture and clean documentation.');
  assert.equal(studentView.privateAdminNotes, undefined);
  assert.equal(studentView.draftMarks, undefined);
  assert.equal(studentView.evaluationHistory, undefined);
});

test('resolveEvaluationSource clearly distinguishes legacy AI evaluations from new manual evaluations', () => {
  const legacyAiSub = {
    id: 'sub_legacy',
    status: 'approved',
    aiFeedback: 'Automated score from legacy model',
    isManuallyVerified: false,
  };
  assert.equal(resolveEvaluationSource(legacyAiSub, { evaluatorType: 'AI' }), 'legacy_ai');
  assert.equal(getEvaluationSourceBadge('legacy_ai')?.label, 'Legacy AI Evaluation');

  const manualSub = {
    id: 'sub_manual',
    status: 'approved',
    isManuallyVerified: true,
    aiFeedback: 'Legacy text preserved',
  };
  assert.equal(resolveEvaluationSource(manualSub, { evaluatorType: 'MANUAL' }), 'manual');
  assert.equal(getEvaluationSourceBadge('manual')?.label, 'Manually Evaluated');

  const unreviewedSub = { id: 'sub_new', status: 'submitted', isManuallyVerified: false };
  assert.equal(resolveEvaluationSource(unreviewedSub, null), 'none');
  assert.equal(getEvaluationSourceBadge('none'), null);
});

test('isEligibleForLeaderboard only allows published approved evaluations', () => {
  assert.equal(
    isEligibleForLeaderboard({ status: 'approved', isPublished: true }, { status: 'passed', isPublished: true }),
    true
  );
  // Historical already-approved legacy records remain eligible
  assert.equal(
    isEligibleForLeaderboard({ status: 'approved' }, { status: 'passed' }),
    true
  );
  // Unpublished drafts / under_review / pending_review / rejected / revision_required NEVER contribute
  assert.equal(
    isEligibleForLeaderboard({ status: 'approved', isPublished: false }, { status: 'passed', isPublished: false }),
    false
  );
  assert.equal(
    isEligibleForLeaderboard({ status: 'draft', isPublished: false }, { status: 'passed', isPublished: true }),
    false
  );
  assert.equal(
    isEligibleForLeaderboard({ status: 'under_review', isPublished: false }, { status: 'passed' }),
    false
  );
  assert.equal(
    isEligibleForLeaderboard({ status: 'pending_review', isPublished: false }, { status: 'passed' }),
    false
  );
  assert.equal(
    isEligibleForLeaderboard({ status: 'revision_required', isPublished: true }, { status: 'passed' }),
    false
  );
  assert.equal(
    isEligibleForLeaderboard({ status: 'rejected', isPublished: true }, { status: 'passed' }),
    false
  );
});

test('status labels match manual evaluation workflow requirements', () => {
  assert.equal(getEvaluationStatusMeta('submitted').label, 'Submitted');
  assert.equal(getEvaluationStatusMeta('pending_review').label, 'Pending Review');
  assert.equal(getEvaluationStatusMeta('under_review').label, 'Under Review');
  assert.equal(getEvaluationStatusMeta('revision_required').label, 'Revision Requested');
  assert.equal(getEvaluationStatusMeta('approved').label, 'Approved');
  assert.equal(getEvaluationStatusMeta('rejected').label, 'Rejected');
  assert.equal(
    SUBMISSION_SUCCESS_MESSAGE,
    'Submission Successful — Your work has been submitted for manual review by the VirIntern evaluation team.'
  );
});

test('source audit confirms automated AI task triggers and Admin AI Control Center are disabled/removed', () => {
  const root = process.cwd();
  const serverSrc = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
  const adminPortalSrc = fs.readFileSync(path.join(root, 'src/components/AdminPortal.tsx'), 'utf8');
  const dataServiceSrc = fs.readFileSync(path.join(root, 'src/services/dataService.ts'), 'utf8');
  const breakdownSrc = fs.readFileSync(path.join(root, 'src/components/RubricEvaluationBreakdown.tsx'), 'utf8');
  const studentSrc = fs.readFileSync(path.join(root, 'src/components/StudentDashboard.tsx'), 'utf8');

  // Background AI evaluation worker must not start automatically
  assert.equal(serverSrc.includes('aiEvalHooks?.startBackgroundWorker'), false);
  // Server must return 410 for /api/gemini/evaluate-task
  assert.match(serverSrc, /AI_EVALUATION_DISABLED/);
  // AdminPortal must not mount AI Control Center tab
  assert.equal(adminPortalSrc.includes('AdminAiControlCenter'), false);
  assert.equal(adminPortalSrc.includes("ai_control"), false);
  // AdminPortal must mount AdminTaskEvaluationPanel
  assert.equal(adminPortalSrc.includes('AdminTaskEvaluationPanel'), true);
  // Student submission flow must not call /api/evaluations/submit-and-evaluate or ai_eval_updated listener
  assert.equal(dataServiceSrc.includes("'/api/evaluations/submit-and-evaluate'"), false);
  assert.equal(dataServiceSrc.includes("es.addEventListener('ai_eval_updated'"), false);
  // RubricEvaluationBreakdown must not call aiEvaluationService
  assert.equal(breakdownSrc.includes('aiEvaluationService'), false);
  // StudentDashboard uses exact required submission confirmation constant
  assert.equal(studentSrc.includes('SUBMISSION_SUCCESS_MESSAGE'), true);
});
