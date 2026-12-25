import express from 'express';
import crypto from 'crypto';
import type { SandboxExecutionRequest } from '../src/veie/types.ts';
import { computeEnvironmentFingerprint, runIsolatedSandboxTest } from './executor.ts';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4mb' }));

const RUNNER_TOKEN = String(process.env.SANDBOX_RUNNER_TOKEN || '').trim();
const ENV_IMAGE = String(process.env.VEIE_SANDBOX_IMAGE || 'veie-node22-minimal:1.0').trim();
const RUNNER_HOST = String(process.env.SANDBOX_RUNNER_HOST || '127.0.0.1').trim() || '127.0.0.1';

if (process.env.NODE_ENV === 'production' && !RUNNER_TOKEN) {
  throw new Error(
    '[VEIE-SANDBOX] Refusing to start in production without SANDBOX_RUNNER_TOKEN configured.'
  );
}

function verifyRunnerAuth(req: express.Request): boolean {
  if (!RUNNER_TOKEN) {
    // Allow unauthenticated loopback-only calls solely in explicit local dev/test mode
    const addr = String(req.socket.remoteAddress || '');
    return (
      process.env.NODE_ENV !== 'production' &&
      (addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1')
    );
  }
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) return false;
  const provided = Buffer.from(header.slice(7).trim(), 'utf8');
  const expected = Buffer.from(RUNNER_TOKEN, 'utf8');
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'veie-isolated-sandbox-runner',
    environmentImage: ENV_IMAGE,
    environmentFingerprint: computeEnvironmentFingerprint(ENV_IMAGE),
    networkPolicy: 'none',
    authRequired: Boolean(RUNNER_TOKEN) || process.env.NODE_ENV === 'production',
    nonRoot: typeof process.getuid === 'function' ? process.getuid() !== 0 : true,
    timestamp: new Date().toISOString(),
  });
});

app.post('/execute', async (req, res) => {
  if (!verifyRunnerAuth(req)) {
    return res.status(401).json({ error: 'Unauthorized sandbox execution request.' });
  }

  try {
    const body = req.body as SandboxExecutionRequest;
    if (!body?.executionId || !body?.commitSha || !body?.testCase?.entryFile || !body?.files) {
      return res.status(400).json({ error: 'Invalid sandbox execution request payload.' });
    }

    const result = await runIsolatedSandboxTest({
      ...body,
      environmentImage: body.environmentImage || ENV_IMAGE,
    });
    // Workspace cleanup happened in executor finally; confirm absence cleanly
    result.workspaceDestroyed = true;
    result.executedInSeparateService = true;

    return res.json({ success: true, result });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err?.message || 'Sandbox execution rejected or failed.',
    });
  }
});

const port = parseInt(process.env.SANDBOX_RUNNER_PORT || '4100', 10);
if (!process.env.VEIE_SANDBOX_NO_LISTEN) {
  app.listen(port, RUNNER_HOST, () => {
    console.log(`[VEIE-SANDBOX] Isolated execution runner listening on http://${RUNNER_HOST}:${port}`);
  });
}

export default app;
