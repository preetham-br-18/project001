import express from 'express';
import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import {
  type AssignmentSubmissionConfig,
  type SubmissionFieldKey,
  type UploadedSubmissionFileMeta,
  type UrlValidatorType,
  BLOCKED_UPLOAD_EXTENSIONS,
  DOMAIN_SUBMISSION_PRESETS,
  SUBMISSION_FIELD_CATALOG,
  buildConfigId,
  isPrivateOrLocalHostname,
  resolveAssignmentSubmissionConfig,
  resolveDomainPresetKey,
  validateSubmissionFieldUrl,
  validateSubmissionFileClientOrServer,
} from '../utils/domainSubmissionConfig.ts';

export interface SubmissionAssetMeta extends UploadedSubmissionFileMeta {
  ownerUid: string;
  ownerEmail?: string;
  storedFileName: string;
  relativePath: string;
  domainId?: string;
  assignmentId?: string;
}

export interface SmartSubmissionHooks {
  resolveEffectiveConfig: (params: {
    domainId?: string;
    domainName?: string;
    taskNumber?: number;
    assignmentId?: string;
  }) => AssignmentSubmissionConfig;
  getConfigMap: () => Record<string, AssignmentSubmissionConfig>;
}

export interface SmartSubmissionRouteDeps {
  dataDir: string;
  loadJsonFile: <T>(filename: string, fallback: T) => T;
  saveJsonFile: (filename: string, data: any) => void;
  requireAuth: express.RequestHandler;
  requireAdmin: express.RequestHandler;
  rateLimiter: express.RequestHandler;
  firestoreAdapter?: {
    saveDocument?: (collection: string, docId: string, data: any) => Promise<any>;
    deleteDocument?: (collection: string, docId: string) => Promise<any>;
  } | null;
}

const CONFIG_FILENAME = 'assignment_submission_configs.json';
const ASSETS_META_FILENAME = 'submission_assets_meta.json';
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const SAFE_DOWNLOAD_MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.yaml': 'application/yaml; charset=utf-8',
  '.yml': 'application/yaml; charset=utf-8',
  '.ipynb': 'application/x-ipynb+json; charset=utf-8',
  '.zip': 'application/zip',
  '.c': 'text/plain; charset=utf-8',
  '.cpp': 'text/plain; charset=utf-8',
  '.h': 'text/plain; charset=utf-8',
};

function sanitizeSafeFileName(rawName: string): string {
  const base = path.basename(String(rawName || 'file'));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 120);
  return cleaned || 'submission_file';
}

function isPrivateIpAddress(rawIp: string): boolean {
  const ip = String(rawIp || '').trim().toLowerCase();
  if (!ip) return true;
  // Unwrap IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  const mappedMatch = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  const normalized = mappedMatch ? mappedMatch[1] : ip;
  if (net.isIPv4(normalized)) {
    return isPrivateOrLocalHostname(normalized);
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::') return true;
    // Unique local fc00::/7 or link-local fe80::/10 or multicast ff00::/8
    if (/^(fc|fd|fe[89ab]|ff)/i.test(normalized)) return true;
    return false;
  }
  return true;
}

/** Validates that the file content starts with an expected signature for binary formats. */
function verifyFileMagicBytes(ext: string, buf: Buffer): boolean {
  if (buf.length < 4) {
    // Allow tiny valid text/code/markdown files only for text formats
    return ['.txt', '.md', '.csv', '.c', '.cpp', '.h', '.yaml', '.yml', '.json'].includes(ext);
  }
  switch (ext) {
    case '.pdf':
      return buf.subarray(0, 5).toString('ascii') === '%PDF-';
    case '.png':
      return (
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47
      );
    case '.jpg':
    case '.jpeg':
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case '.webp':
      return (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case '.zip':
    case '.docx':
    case '.pptx':
    case '.xlsx':
      // Standard ZIP local file header (PK\x03\x04) or empty archive (PK\x05\x06)
      return (
        buf[0] === 0x50 &&
        buf[1] === 0x4b &&
        ((buf[2] === 0x03 && buf[3] === 0x04) || (buf[2] === 0x05 && buf[3] === 0x06))
      );
    case '.ipynb':
    case '.json': {
      const head = buf.subarray(0, 64).toString('utf8').trimStart();
      return head.startsWith('{') || head.startsWith('[');
    }
    default:
      return true;
  }
}

async function checkPublicUrlSafetyForProbe(rawUrl: string): Promise<{ ok: boolean; error?: string; parsed?: URL }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Malformed URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs can be checked.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded credentials are not allowed.' };
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || isPrivateOrLocalHostname(hostname)) {
    return { ok: false, error: 'Private or local addresses cannot be checked.' };
  }
  if (net.isIP(hostname) && isPrivateIpAddress(hostname)) {
    return { ok: false, error: 'Private or local IP addresses cannot be checked.' };
  }
  if (!net.isIP(hostname)) {
    try {
      const records = await dns.lookup(hostname, { all: true, verbatim: true });
      if (!records.length) {
        return { ok: false, error: 'Domain could not be resolved.' };
      }
      for (const rec of records) {
        if (isPrivateIpAddress(rec.address)) {
          return { ok: false, error: 'URL resolves to a restricted private network address.' };
        }
      }
    } catch {
      return { ok: false, error: 'Domain could not be reached or resolved.' };
    }
  }
  return { ok: true, parsed };
}

function resolveContainedSubmissionPath(assetsRoot: string, ownerUid: string, storedFileName: string): string | null {
  const safeUid = String(ownerUid || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const safeName = path.basename(String(storedFileName || ''));
  if (!safeUid || !safeName || safeName !== storedFileName || safeName.includes('..')) {
    return null;
  }
  const resolvedRoot = path.resolve(assetsRoot);
  const userDir = path.resolve(resolvedRoot, safeUid);
  if (!userDir.startsWith(resolvedRoot + path.sep)) return null;
  const fullPath = path.resolve(userDir, safeName);
  if (!fullPath.startsWith(userDir + path.sep)) return null;
  return fullPath;
}

export function registerSmartSubmissionRoutes(
  app: express.Express,
  deps: SmartSubmissionRouteDeps
): SmartSubmissionHooks {
  const assetsRoot = path.resolve(deps.dataDir, 'submission_assets');
  if (!fs.existsSync(assetsRoot)) {
    try {
      fs.mkdirSync(assetsRoot, { recursive: true });
    } catch {
      // ignore if read-only; upload handler checks again
    }
  }

  const configStore = new Map<string, AssignmentSubmissionConfig>(
    Object.entries(deps.loadJsonFile<Record<string, AssignmentSubmissionConfig>>(CONFIG_FILENAME, {}))
  );
  const assetMetaStore = new Map<string, SubmissionAssetMeta>(
    Object.entries(deps.loadJsonFile<Record<string, SubmissionAssetMeta>>(ASSETS_META_FILENAME, {}))
  );

  const persistConfigs = () => {
    deps.saveJsonFile(CONFIG_FILENAME, Object.fromEntries(configStore));
  };
  const persistAssetsMeta = () => {
    deps.saveJsonFile(ASSETS_META_FILENAME, Object.fromEntries(assetMetaStore));
  };

  const resolveEffectiveConfig = (params: {
    domainId?: string;
    domainName?: string;
    taskNumber?: number;
    assignmentId?: string;
  }): AssignmentSubmissionConfig => {
    const cleanDomainId = String(params.domainId || 'web-dev').trim().toLowerCase();
    const taskNum = params.taskNumber ? Number(params.taskNumber) : undefined;
    const candidateIds: string[] = [];

    if (params.assignmentId && String(params.assignmentId).trim()) {
      candidateIds.push(buildConfigId(cleanDomainId, taskNum, String(params.assignmentId).trim()));
    }
    if (taskNum) {
      candidateIds.push(buildConfigId(cleanDomainId, taskNum));
    }
    candidateIds.push(buildConfigId(cleanDomainId));

    const presetKey = resolveDomainPresetKey(cleanDomainId, params.domainName);
    if (presetKey !== cleanDomainId) {
      if (taskNum) candidateIds.push(buildConfigId(presetKey, taskNum));
      candidateIds.push(buildConfigId(presetKey));
    }

    let matched: AssignmentSubmissionConfig | null = null;
    for (const cid of candidateIds) {
      const hit = configStore.get(cid);
      if (hit) {
        matched = hit;
        break;
      }
    }

    return resolveAssignmentSubmissionConfig(cleanDomainId, params.domainName, taskNum, matched);
  };

  // GET all 15 domain presets + admin-saved overrides
  app.get('/api/submission-configs', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      presets: DOMAIN_SUBMISSION_PRESETS,
      overrides: Object.fromEntries(configStore),
      fieldCatalog: SUBMISSION_FIELD_CATALOG,
    });
  });

  // GET resolved effective configuration for a specific domain / task / assignment
  app.get('/api/submission-configs/resolve', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const domainId = String(req.query.domainId || 'web-dev');
    const domainName = req.query.domainName ? String(req.query.domainName) : undefined;
    const taskNumber = req.query.taskNumber ? Number(req.query.taskNumber) : undefined;
    const assignmentId = req.query.assignmentId ? String(req.query.assignmentId) : undefined;

    const config = resolveEffectiveConfig({ domainId, domainName, taskNumber, assignmentId });
    return res.json({ success: true, config });
  });

  // Admin: save/update domain or assignment-level submission config override
  app.post('/api/admin/submission-configs', deps.requireAdmin, async (req, res) => {
    try {
      const authUser = (req as any).authUser as { uid: string; email?: string };
      const body = req.body || {};
      const domainId = String(body.domainId || '').trim();
      if (!domainId) {
        return res.status(400).json({ error: 'domainId is required.' });
      }
      const taskNumber =
        body.taskNumber !== undefined && body.taskNumber !== null && body.taskNumber !== ''
          ? Math.min(10, Math.max(1, Number(body.taskNumber)))
          : undefined;
      const assignmentId = body.assignmentId ? String(body.assignmentId).trim() : undefined;
      const configId =
        body.id && SAFE_ID_RE.test(String(body.id).trim())
          ? String(body.id).trim()
          : buildConfigId(domainId, taskNumber, assignmentId);

      const validFieldKeys = new Set(Object.keys(SUBMISSION_FIELD_CATALOG) as SubmissionFieldKey[]);
      const rawMandatory = Array.isArray(body.mandatoryFields) ? body.mandatoryFields : [];
      const mandatoryFields = rawMandatory.filter((k: any): k is SubmissionFieldKey =>
        validFieldKeys.has(k)
      );
      const mandatorySet = new Set(mandatoryFields);

      const mandatoryOneOfGroups = Array.isArray(body.mandatoryOneOfGroups)
        ? body.mandatoryOneOfGroups
            .slice(0, 6)
            .map((g: any, idx: number) => ({
              id: String(g?.id || `group_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64),
              label: String(g?.label || 'Provide at least one').trim().slice(0, 160),
              fields: Array.isArray(g?.fields)
                ? (g.fields as any[]).filter((k): k is SubmissionFieldKey => validFieldKeys.has(k))
                : [],
            }))
            .filter((g: { fields: SubmissionFieldKey[] }) => g.fields.length >= 2)
        : [];

      const groupFieldSet = new Set<SubmissionFieldKey>();
      mandatoryOneOfGroups.forEach((g: { fields: SubmissionFieldKey[] }) =>
        g.fields.forEach((f) => groupFieldSet.add(f))
      );

      const rawOptional = Array.isArray(body.optionalFields) ? body.optionalFields : [];
      const optionalFields = rawOptional.filter(
        (k: any): k is SubmissionFieldKey =>
          validFieldKeys.has(k) && !mandatorySet.has(k) && !groupFieldSet.has(k)
      );

      if (mandatoryFields.length === 0 && mandatoryOneOfGroups.length === 0 && optionalFields.length === 0) {
        return res.status(400).json({
          error: 'At least one submission field must be configured as required or optional.',
        });
      }

      const validUrlTypes = new Set<UrlValidatorType>([
        'github',
        'figma',
        'colab_or_notebook',
        'live_url',
        'video',
        'document',
        'portfolio',
        'archive',
        'image_url',
        'general_url',
      ]);
      const acceptedUrlTypes = Array.isArray(body.acceptedUrlTypes)
        ? body.acceptedUrlTypes.filter((t: any): t is UrlValidatorType => validUrlTypes.has(t))
        : [];

      const acceptedFileFormats = Array.isArray(body.acceptedFileFormats)
        ? body.acceptedFileFormats
            .map((e: any) => String(e || '').trim().toLowerCase())
            .map((e: string) => (e.startsWith('.') ? e : `.${e}`))
            .filter((e: string) => /^\.[a-z0-9]{1,10}$/.test(e) && !BLOCKED_UPLOAD_EXTENSIONS.has(e))
        : [];

      const maxFileSizeMb = Math.min(10, Math.max(1, Number(body.maxFileSizeMb || 5)));
      const maxMarks = Math.min(1000, Math.max(1, Number(body.maxMarks || 100)));

      const rubricCriteria = Array.isArray(body.rubricCriteria)
        ? body.rubricCriteria
            .slice(0, 20)
            .map((c: any) => ({
              criterion: String(c?.criterion || '').trim().slice(0, 160),
              maxMarks: Math.max(0, Math.min(1000, Number(c?.maxMarks || 0))),
            }))
            .filter((c: { criterion: string; maxMarks: number }) => c.criterion.length > 0)
        : undefined;

      const resolved = resolveAssignmentSubmissionConfig(domainId, body.domainName, taskNumber, {
        id: configId,
        assignmentId,
        domainId,
        taskNumber,
        title: body.title ? String(body.title).trim().slice(0, 180) : undefined,
        description: body.description ? String(body.description).trim().slice(0, 3000) : undefined,
        mandatoryFields,
        mandatoryOneOfGroups,
        optionalFields,
        acceptedUrlTypes: acceptedUrlTypes.length > 0 ? acceptedUrlTypes : undefined,
        acceptedFileFormats: acceptedFileFormats.length > 0 ? acceptedFileFormats : undefined,
        maxFileSizeMb,
        allowFileUploads:
          typeof body.allowFileUploads === 'boolean' ? body.allowFileUploads : true,
        submissionDeadline: body.submissionDeadline
          ? String(body.submissionDeadline).trim().slice(0, 64)
          : undefined,
        maxMarks,
        rubricCriteria,
        safetyNotice: body.safetyNotice
          ? String(body.safetyNotice).trim().slice(0, 500)
          : undefined,
        updatedAt: new Date().toISOString(),
        updatedBy: authUser?.email || authUser?.uid || 'admin',
      });

      configStore.set(configId, resolved);
      persistConfigs();

      if (deps.firestoreAdapter?.saveDocument) {
        await deps.firestoreAdapter
          .saveDocument('assignment_submission_configs', configId, resolved)
          .catch((err) => {
            console.warn('[smart-submissions] Firestore mirror skipped:', err?.message || err);
          });
      }

      return res.json({ success: true, config: resolved });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to save submission configuration.' });
    }
  });

  // Admin: reset an override back to the domain default preset
  app.delete('/api/admin/submission-configs/:configId', deps.requireAdmin, async (req, res) => {
    try {
      const configId = String(req.params.configId || '').trim();
      if (!SAFE_ID_RE.test(configId)) {
        return res.status(400).json({ error: 'Invalid configuration ID.' });
      }
      const existed = configStore.delete(configId);
      if (existed) {
        persistConfigs();
      }
      if (deps.firestoreAdapter?.deleteDocument) {
        await deps.firestoreAdapter
          .deleteDocument('assignment_submission_configs', configId)
          .catch(() => {});
      }
      return res.json({ success: true, deleted: existed });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to reset submission configuration.' });
    }
  });

  // Authenticated student/admin link validation + SSRF-safe reachability probe
  // IMPORTANT: Never awards marks or approves a submission automatically.
  app.post('/api/submissions/validate-url', deps.requireAuth, deps.rateLimiter, async (req, res) => {
    try {
      const fieldKey = String(req.body?.fieldKey || 'live_url') as SubmissionFieldKey;
      const rawUrl = String(req.body?.url || '').trim();
      if (!rawUrl) {
        return res.status(400).json({ valid: false, reachable: false, error: 'URL is required.' });
      }
      const formatCheck = validateSubmissionFieldUrl(
        fieldKey in SUBMISSION_FIELD_CATALOG ? fieldKey : 'live_url',
        rawUrl
      );
      if (!formatCheck.valid || !formatCheck.normalizedUrl) {
        return res.status(400).json({
          valid: false,
          reachable: false,
          error: formatCheck.error || 'Invalid URL.',
        });
      }

      const checkReachability = req.body?.checkReachability !== false;
      if (!checkReachability) {
        return res.json({
          valid: true,
          normalizedUrl: formatCheck.normalizedUrl,
          reachable: null,
          note: 'Format validated. Administrator will manually verify content during review.',
        });
      }

      let currentUrl = formatCheck.normalizedUrl;
      let statusCode: number | undefined;
      let reachable = false;
      let warning: string | undefined;

      for (let hop = 0; hop <= 2; hop++) {
        const safety = await checkPublicUrlSafetyForProbe(currentUrl);
        if (!safety.ok || !safety.parsed) {
          return res.status(400).json({
            valid: false,
            reachable: false,
            error: safety.error || 'URL could not be safely checked.',
          });
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3500);
        try {
          const response = await fetch(safety.parsed.toString(), {
            method: 'HEAD',
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'User-Agent': 'VirIntern-LinkCheck/1.0',
            },
          });
          clearTimeout(timeout);
          statusCode = response.status;

          if (statusCode >= 300 && statusCode < 400) {
            const loc = response.headers.get('location');
            if (!loc || hop === 2) {
              reachable = true;
              warning = 'Link redirected multiple times — please verify it opens publicly.';
              break;
            }
            const nextUrl = new URL(loc, safety.parsed).toString();
            currentUrl = nextUrl;
            continue;
          }

          if (statusCode >= 200 && statusCode < 400) {
            reachable = true;
          } else if (statusCode === 405 || statusCode === 403 || statusCode === 401) {
            // Many platforms (Figma/LinkedIn/Drive/Vercel) block HEAD requests; format is still valid.
            reachable = true;
            warning =
              statusCode === 401 || statusCode === 403
                ? 'Link responded with restricted access. Ensure sharing is set to "Anyone with the link can view".'
                : 'Server responded to check; please confirm the page opens in an incognito browser.';
          } else {
            reachable = false;
            warning = `Link returned HTTP ${statusCode}. Double-check that the URL is live and public.`;
          }
          break;
        } catch (fetchErr: any) {
          clearTimeout(timeout);
          reachable = false;
          warning =
            fetchErr?.name === 'AbortError'
              ? 'Link took too long to respond. Format is valid, but confirm it loads publicly.'
              : 'Could not reach host right now. Format is valid; administrator will review manually.';
          break;
        }
      }

      return res.json({
        valid: true,
        normalizedUrl: formatCheck.normalizedUrl,
        reachable,
        statusCode,
        warning,
        note: 'Manual review required: passing a link check does not award marks automatically.',
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'URL validation failed.' });
    }
  });

  // Authenticated file upload with route-local 15MB JSON parser, magic-byte check & path confinement
  app.post(
    '/api/submissions/upload',
    express.json({ limit: '15mb' }),
    deps.requireAuth,
    deps.rateLimiter,
    (req, res) => {
      try {
        const authUser = (req as any).authUser as { uid: string; email?: string };
        const { fileName, mimeType, base64Data, fieldKey, domainId, domainName, taskNumber, assignmentId } =
          req.body || {};

        if (!fileName || !base64Data || typeof base64Data !== 'string') {
          return res.status(400).json({ error: 'fileName and base64Data are required.' });
        }

        const effectiveConfig = resolveEffectiveConfig({
          domainId: domainId ? String(domainId) : undefined,
          domainName: domainName ? String(domainName) : undefined,
          taskNumber: taskNumber ? Number(taskNumber) : undefined,
          assignmentId: assignmentId ? String(assignmentId) : undefined,
        });

        if (!effectiveConfig.allowFileUploads) {
          return res.status(400).json({ error: 'File uploads are disabled for this assignment.' });
        }

        const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
        const fileBuffer = Buffer.from(cleanBase64, 'base64');

        const safeOriginalName = sanitizeSafeFileName(String(fileName));
        const fileCheck = validateSubmissionFileClientOrServer({
          fileName: safeOriginalName,
          sizeBytes: fileBuffer.length,
          acceptedFormats: effectiveConfig.acceptedFileFormats,
          maxFileSizeMb: effectiveConfig.maxFileSizeMb,
        });

        if (!fileCheck.valid || !fileCheck.extension) {
          return res.status(400).json({ error: fileCheck.error || 'Invalid file upload.' });
        }

        if (!verifyFileMagicBytes(fileCheck.extension, fileBuffer)) {
          return res.status(400).json({
            error: `File contents do not match the "${fileCheck.extension}" format. Please upload an authentic file.`,
          });
        }

        const safeUid = String(authUser.uid || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
        if (!safeUid) {
          return res.status(403).json({ error: 'Invalid user identifier.' });
        }

        const fileId = `sf_${crypto.randomBytes(12).toString('hex')}`;
        const storedFileName = `${fileId}_${safeOriginalName}`;
        const targetPath = resolveContainedSubmissionPath(assetsRoot, safeUid, storedFileName);
        if (!targetPath) {
          return res.status(400).json({ error: 'Invalid upload destination path.' });
        }

        const userDir = path.dirname(targetPath);
        fs.mkdirSync(userDir, { recursive: true });
        fs.writeFileSync(targetPath, fileBuffer);

        const safeFieldKey = String(fieldKey || 'documentation_url').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        const resolvedMime =
          SAFE_DOWNLOAD_MIME_MAP[fileCheck.extension] ||
          (typeof mimeType === 'string' && mimeType.trim() ? mimeType.trim().slice(0, 120) : 'application/octet-stream');

        const meta: SubmissionAssetMeta = {
          fileId,
          fieldKey: safeFieldKey,
          fileName: safeOriginalName,
          mimeType: resolvedMime,
          sizeBytes: fileBuffer.length,
          downloadUrl: `/api/submissions/files/${fileId}`,
          uploadedAt: new Date().toISOString(),
          ownerUid: authUser.uid,
          ownerEmail: authUser.email,
          storedFileName,
          relativePath: path.posix.join(safeUid, storedFileName),
          domainId: effectiveConfig.domainId,
          assignmentId: effectiveConfig.assignmentId,
        };

        assetMetaStore.set(fileId, meta);
        persistAssetsMeta();

        return res.json({
          success: true,
          file: {
            fileId: meta.fileId,
            fieldKey: meta.fieldKey,
            fileName: meta.fileName,
            mimeType: meta.mimeType,
            sizeBytes: meta.sizeBytes,
            downloadUrl: meta.downloadUrl,
            uploadedAt: meta.uploadedAt,
          } satisfies UploadedSubmissionFileMeta,
        });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'File upload failed.' });
      }
    }
  );

  // Authenticated owner-or-admin-only file download (prevents cross-student leakage & XSS rendering)
  app.get('/api/submissions/files/:fileId', deps.requireAuth, (req, res) => {
    try {
      const authUser = (req as any).authUser as { uid: string };
      const isAdminCaller = Boolean((req as any).isAdminCaller);
      const fileId = String(req.params.fileId || '').trim();
      if (!SAFE_ID_RE.test(fileId)) {
        return res.status(400).json({ error: 'Invalid file ID.' });
      }
      const meta = assetMetaStore.get(fileId);
      if (!meta) {
        return res.status(404).json({ error: 'Submission file not found.' });
      }
      if (!isAdminCaller && meta.ownerUid !== authUser.uid) {
        return res.status(403).json({ error: 'You do not have permission to access this file.' });
      }
      const diskPath = resolveContainedSubmissionPath(assetsRoot, meta.ownerUid, meta.storedFileName);
      if (!diskPath || !fs.existsSync(diskPath)) {
        return res.status(404).json({ error: 'Uploaded file is no longer available on disk.' });
      }

      const safeHeaderName = sanitizeSafeFileName(meta.fileName).replace(/"/g, '');
      res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeHeaderName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      return res.sendFile(diskPath);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to download file.' });
    }
  });

  return {
    resolveEffectiveConfig,
    getConfigMap: () => Object.fromEntries(configStore),
  };
}
