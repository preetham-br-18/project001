import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  DOMAIN_SUBMISSION_PRESETS,
  resolveAssignmentSubmissionConfig,
  resolveDomainPresetKey,
  validateDomainSubmission,
  validateSubmissionFieldUrl,
  validateSubmissionFileClientOrServer,
} from './domainSubmissionConfig.ts';
import { registerSmartSubmissionRoutes } from '../server/smartSubmissionRoutes.ts';

test('All 15 domain presets (A-O) are defined and resolve accurately', () => {
  const expectedKeys = [
    'web-dev',
    'app-dev',
    'ai-ml',
    'data-science',
    'python-dev',
    'java-dev',
    'c-cpp',
    'ui-ux',
    'graphic-design',
    'digital-marketing',
    'content-writing',
    'cybersecurity',
    'cloud-computing',
    'iot',
    'entrepreneurship',
  ];
  assert.equal(Object.keys(DOMAIN_SUBMISSION_PRESETS).length, 15);
  for (const key of expectedKeys) {
    assert.ok(DOMAIN_SUBMISSION_PRESETS[key], `Missing domain preset: ${key}`);
    assert.equal(resolveDomainPresetKey(key), key);
  }
  assert.equal(resolveDomainPresetKey('content-creation'), 'content-writing');
  assert.equal(resolveDomainPresetKey('ece-engineering'), 'iot');
  assert.equal(resolveDomainPresetKey('unknown-id', 'UI/UX Design Track'), 'ui-ux');
  assert.ok(DOMAIN_SUBMISSION_PRESETS.cybersecurity.safetyNotice);
});

test('URL validators enforce platform rules and reject unsafe/private URLs', () => {
  assert.equal(
    validateSubmissionFieldUrl('github_repo', 'https://github.com/virintern/sample-project').valid,
    true
  );
  assert.equal(
    validateSubmissionFieldUrl('github_repo', 'https://github.com/virintern').valid,
    false
  );
  assert.equal(
    validateSubmissionFieldUrl('github_repo', 'https://gitlab.com/virintern/project').valid,
    false
  );

  assert.equal(
    validateSubmissionFieldUrl('figma_url', 'https://www.figma.com/design/abc123/App').valid,
    true
  );
  assert.equal(
    validateSubmissionFieldUrl('figma_url', 'https://www.figma.com/').valid,
    false
  );
  assert.equal(
    validateSubmissionFieldUrl('colab_notebook', 'https://colab.research.google.com/drive/1abc').valid,
    true
  );
  assert.equal(
    validateSubmissionFieldUrl('colab_notebook', 'https://random-blog.org/note').valid,
    false
  );

  assert.equal(validateSubmissionFieldUrl('live_url', 'javascript:alert(1)').valid, false);
  assert.equal(validateSubmissionFieldUrl('live_url', 'http://localhost:3000/app').valid, false);
  assert.equal(validateSubmissionFieldUrl('live_url', 'http://127.0.0.1/secret').valid, false);
  assert.equal(validateSubmissionFieldUrl('live_url', 'http://192.168.1.10/panel').valid, false);
  assert.equal(validateSubmissionFieldUrl('live_url', 'https://user:pass@example.org/app').valid, false);
  assert.equal(validateSubmissionFieldUrl('live_url', 'https://my-app.vercel.app').valid, true);
});

test('Mandatory fields and OR groups are strictly enforced; optional fields stay optional', () => {
  // Web Development: requires github_repo AND live_url
  const webCfg = resolveAssignmentSubmissionConfig('web-dev', 'Web Development', 2);
  const webMissing = validateDomainSubmission({
    config: webCfg,
    submittedLinks: { github_repo: 'https://github.com/student/site' },
    uploadedFiles: [],
  });
  assert.equal(webMissing.valid, false);
  assert.ok(webMissing.errors.live_url);

  const webOk = validateDomainSubmission({
    config: webCfg,
    submittedLinks: {
      github_repo: 'https://github.com/student/site',
      live_url: 'https://student-site.vercel.app',
    },
    uploadedFiles: [],
  });
  assert.equal(webOk.valid, true);
  assert.equal(webOk.satisfiedMandatoryCount, 2);

  // Content Writing: OR group (written_content_doc OR published_article_url)
  const contentCfg = resolveAssignmentSubmissionConfig('content-writing', 'Content Writing', 3);
  const contentEmpty = validateDomainSubmission({
    config: contentCfg,
    submittedLinks: {},
    uploadedFiles: [],
  });
  assert.equal(contentEmpty.valid, false);

  const contentOk = validateDomainSubmission({
    config: contentCfg,
    submittedLinks: { published_article_url: 'https://medium.com/@student/my-article' },
    uploadedFiles: [],
  });
  assert.equal(contentOk.valid, true);
});

test('File validator blocks executables, empty files, and oversize uploads', () => {
  assert.equal(
    validateSubmissionFileClientOrServer({
      fileName: 'report.pdf',
      sizeBytes: 1024 * 100,
      acceptedFormats: ['.pdf', '.png'],
      maxFileSizeMb: 5,
    }).valid,
    true
  );
  for (const dangerous of ['malware.exe', 'script.sh', 'page.html', 'vector.svg', 'code.js']) {
    assert.equal(
      validateSubmissionFileClientOrServer({
        fileName: dangerous,
        sizeBytes: 1024,
        acceptedFormats: ['.pdf', '.png', '.exe', '.sh', '.html', '.svg', '.js'],
        maxFileSizeMb: 5,
      }).valid,
      false,
      `Expected ${dangerous} to be blocked`
    );
  }
  assert.equal(
    validateSubmissionFileClientOrServer({
      fileName: 'empty.pdf',
      sizeBytes: 0,
      acceptedFormats: ['.pdf'],
      maxFileSizeMb: 5,
    }).valid,
    false
  );
  assert.equal(
    validateSubmissionFileClientOrServer({
      fileName: 'huge.pdf',
      sizeBytes: 6 * 1024 * 1024,
      acceptedFormats: ['.pdf'],
      maxFileSizeMb: 5,
    }).valid,
    false
  );
});

test('Smart submission backend routes enforce auth, admin RBAC, magic bytes, SSRF blocking, and owner-only downloads', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vi-smart-sub-'));
  const jsonStore = new Map<string, any>();

  const app = express();
  app.use(express.json());

  const mockAuth: express.RequestHandler = (req, res, next) => {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    if (token === 'admin') {
      (req as any).authUser = { uid: 'admin_1', email: 'admin@virintern.in' };
      (req as any).isAdminCaller = true;
    } else if (token === 'student_a') {
      (req as any).authUser = { uid: 'stu_a', email: 'a@example.com' };
      (req as any).isAdminCaller = false;
    } else if (token === 'student_b') {
      (req as any).authUser = { uid: 'stu_b', email: 'b@example.com' };
      (req as any).isAdminCaller = false;
    } else {
      return res.status(401).json({ error: 'Invalid token' });
    }
    return next();
  };

  const mockAdmin: express.RequestHandler = (req, res, next) => {
    mockAuth(req, res, () => {
      if (!(req as any).isAdminCaller) {
        return res.status(403).json({ error: 'Admin required' });
      }
      return next();
    });
  };

  registerSmartSubmissionRoutes(app, {
    dataDir: tmpDir,
    loadJsonFile: (filename, fallback) => jsonStore.get(filename) ?? fallback,
    saveJsonFile: (filename, data) => {
      jsonStore.set(filename, data);
    },
    requireAuth: mockAuth,
    requireAdmin: mockAdmin,
    rateLimiter: (_req, _res, next) => next(),
    firestoreAdapter: null,
  });

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Student cannot modify admin configs
    const forbidCfg = await fetch(`${baseUrl}/api/admin/submission-configs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer student_a',
      },
      body: JSON.stringify({ domainId: 'web-dev', mandatoryFields: ['github_repo'] }),
    });
    assert.equal(forbidCfg.status, 403);

    // 2. Admin saves custom override & resolve returns it
    const saveCfg = await fetch(`${baseUrl}/api/admin/submission-configs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin',
      },
      body: JSON.stringify({
        domainId: 'web-dev',
        taskNumber: 4,
        mandatoryFields: ['github_repo', 'live_url', 'documentation_url'],
        maxMarks: 150,
        maxFileSizeMb: 4,
      }),
    });
    assert.equal(saveCfg.status, 200);

    const resolveRes = await fetch(`${baseUrl}/api/submission-configs/resolve?domainId=web-dev&taskNumber=4`);
    const resolvedJson = await resolveRes.json();
    assert.equal(resolvedJson.config.isCustomOverride, true);
    assert.equal(resolvedJson.config.maxMarks, 150);
    assert.ok(resolvedJson.config.mandatoryFields.includes('documentation_url'));

    // 3. SSRF blocking on validate-url
    const ssrfRes = await fetch(`${baseUrl}/api/submissions/validate-url`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer student_a',
      },
      body: JSON.stringify({
        fieldKey: 'live_url',
        url: 'http://169.254.169.254/latest/meta-data/',
      }),
    });
    assert.equal(ssrfRes.status, 400);

    // 4. Spoofed PDF magic bytes rejected
    const fakePdf = Buffer.from('not really a pdf').toString('base64');
    const badUpload = await fetch(`${baseUrl}/api/submissions/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer student_a',
      },
      body: JSON.stringify({
        fileName: 'report.pdf',
        mimeType: 'application/pdf',
        base64Data: fakePdf,
        fieldKey: 'project_report',
        domainId: 'ai-ml',
      }),
    });
    assert.equal(badUpload.status, 400);

    // 5. Real PDF upload succeeds and enforces owner-or-admin downloads
    const realPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF').toString('base64');
    const goodUpload = await fetch(`${baseUrl}/api/submissions/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer student_a',
      },
      body: JSON.stringify({
        fileName: '../../evil_report.pdf',
        mimeType: 'application/pdf',
        base64Data: realPdf,
        fieldKey: 'project_report',
        domainId: 'ai-ml',
      }),
    });
    assert.equal(goodUpload.status, 200);
    const uploaded = (await goodUpload.json()).file;
    assert.equal(uploaded.fileName, 'evil_report.pdf');

    // Cross-student access blocked
    const otherStudentGet = await fetch(`${baseUrl}${uploaded.downloadUrl}`, {
      headers: { Authorization: 'Bearer student_b' },
    });
    assert.equal(otherStudentGet.status, 403);

    // Owner allowed with attachment + nosniff
    const ownerGet = await fetch(`${baseUrl}${uploaded.downloadUrl}`, {
      headers: { Authorization: 'Bearer student_a' },
    });
    assert.equal(ownerGet.status, 200);
    assert.equal(ownerGet.headers.get('x-content-type-options'), 'nosniff');
    assert.match(ownerGet.headers.get('content-disposition') || '', /attachment/i);

    // Admin allowed
    const adminGet = await fetch(`${baseUrl}${uploaded.downloadUrl}`, {
      headers: { Authorization: 'Bearer admin' },
    });
    assert.equal(adminGet.status, 200);

    // 6. Admin reset deletes override and falls back to domain default
    const delRes = await fetch(`${baseUrl}/api/admin/submission-configs/web-dev_t4`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer admin' },
    });
    assert.equal(delRes.status, 200);
    const afterReset = await (
      await fetch(`${baseUrl}/api/submission-configs/resolve?domainId=web-dev&taskNumber=4`)
    ).json();
    assert.equal(afterReset.config.isCustomOverride, false);
    assert.equal(afterReset.config.maxMarks, 100);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
