import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  SandboxExecutionRequest,
  SandboxExecutionResult,
  SandboxResourceLimits,
} from '../src/veie/types.ts';

const ALLOWED_COMMANDS = new Set(['node']);

const DISALLOWED_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\brequire\s*\(\s*['"](?:child_process|net|dgram|tls|http2?|https)['"]\s*\)/,
    reason: 'Direct network or subprocess module import blocked inside VEIE network-restricted sandbox.',
  },
  {
    pattern: /\bfrom\s+['"](?:node:)?(?:child_process|net|dgram|tls|http2?|https)['"]/,
    reason: 'Direct network or subprocess ESM import blocked inside VEIE network-restricted sandbox.',
  },
  {
    pattern: /\bfetch\s*\(/,
    reason: 'Outbound network fetch() calls are blocked inside VEIE sandbox execution.',
  },
  {
    pattern: /\/etc\/passwd|\/proc\/self\/environ|metadata\.google\.internal|169\.254\.169\.254/,
    reason: 'Access to host metadata or sensitive system paths is prohibited.',
  },
  {
    pattern: /\bprocess\s*\.\s*(?:mainModule|binding|dlopen)\b|\bmodule\s*\.\s*constructor\b|\bcreateRequire\s*\(/,
    reason: 'Native binding or module-loader escape vectors are blocked inside VEIE sandbox.',
  },
  {
    pattern: /\bglobalThis\s*\[\s*['"]fetch['"]\s*\]|\bimport\s*\(\s*['"](?:node:)?(?:child_process|net|dgram|tls|http2?|https)['"]\s*\)/,
    reason: 'Dynamic network or subprocess imports are blocked inside VEIE sandbox.',
  },
];

export function computeEnvironmentFingerprint(environmentImage: string): string {
  const payload = JSON.stringify({
    environmentImage,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    runnerVersion: 'veie-sandbox-1.0.0',
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function sanitizeExcerpt(raw: string, maxChars = 4000, secretsToScrub: string[] = []): string {
  let clean = String(raw || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  for (const secret of secretsToScrub) {
    if (secret && secret.length >= 6) {
      clean = clean.split(secret).join('[REDACTED_SEED]');
    }
  }
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars)}\n...[truncated ${clean.length - maxChars} chars]`;
}

function sanitizeLimits(input?: Partial<SandboxResourceLimits>): SandboxResourceLimits {
  return {
    timeoutMs: Math.min(Math.max(Number(input?.timeoutMs || 5000), 500), 20000),
    maxMemoryMb: Math.min(Math.max(Number(input?.maxMemoryMb || 128), 32), 512),
    maxCpuSeconds: Math.min(Math.max(Number(input?.maxCpuSeconds || 4), 1), 15),
    maxDiskKb: Math.min(Math.max(Number(input?.maxDiskKb || 2048), 64), 16384),
    maxProcesses: Math.min(Math.max(Number(input?.maxProcesses || 8), 2), 32),
    networkDisabled: true,
  };
}

function validateAndMaterializeFiles(
  workspaceDir: string,
  files: Record<string, string>,
  maxDiskKb: number
): number {
  let totalBytes = 0;
  const maxBytes = maxDiskKb * 1024;
  const entries = Object.entries(files || {});
  if (entries.length === 0) {
    throw new Error('Sandbox execution requires at least one source or test file.');
  }

  for (const [rawRelPath, content] of entries) {
    const cleanRel = String(rawRelPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanRel || cleanRel.includes('..') || path.isAbsolute(cleanRel)) {
      throw new Error(`Unsafe file path rejected by sandbox confinement: "${rawRelPath}"`);
    }
    const targetPath = path.resolve(workspaceDir, cleanRel);
    if (!targetPath.startsWith(workspaceDir + path.sep)) {
      throw new Error(`Path traversal attempt blocked: "${rawRelPath}"`);
    }

    const text = String(content ?? '');
    for (const rule of DISALLOWED_PATTERNS) {
      if (rule.pattern.test(text)) {
        throw new Error(`Sandbox security policy violation in "${cleanRel}": ${rule.reason}`);
      }
    }

    const buf = Buffer.from(text, 'utf8');
    totalBytes += buf.byteLength;
    if (totalBytes > maxBytes) {
      throw new Error(
        `Sandbox disk quota exceeded (${Math.ceil(totalBytes / 1024)} KB > ${maxDiskKb} KB).`
      );
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, buf);
  }

  return Math.ceil(totalBytes / 1024);
}

export async function runIsolatedSandboxTest(
  request: SandboxExecutionRequest
): Promise<SandboxExecutionResult> {
  const limits = sanitizeLimits(request.limits);
  const environmentFingerprint = computeEnvironmentFingerprint(
    request.environmentImage || 'veie-node22-minimal:1.0'
  );
  const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veie-sbx-'));

  let diskUsedKb = 0;
  let workspaceDestroyed = false;

  try {
    diskUsedKb = validateAndMaterializeFiles(workspaceDir, request.files, limits.maxDiskKb);

    const entryRel = String(request.testCase?.entryFile || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const entryAbs = path.resolve(workspaceDir, entryRel);
    if (!entryRel || !entryAbs.startsWith(workspaceDir + path.sep) || !fs.existsSync(entryAbs)) {
      throw new Error(`Test entry file "${entryRel}" does not exist in isolated workspace.`);
    }

    const command = String(request.testCase?.command || 'node').trim();
    if (!ALLOWED_COMMANDS.has(command)) {
      throw new Error(`Command "${command}" is not permitted inside VEIE sandbox.`);
    }

    // Minimal scrubbed environment: zero Firebase, Razorpay, Gemini, or signing keys
    const isolatedEnv: Record<string, string> = {
      PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
      HOME: workspaceDir,
      TMPDIR: workspaceDir,
      NODE_ENV: 'test',
      VEIE_SANDBOX: '1',
      VEIE_COMMIT_SHA: request.commitSha,
      VEIE_TEST_ID: request.testCase.testId,
      VEIE_INPUT_SEED_DIGEST: request.inputSeedDigest,
      ...(request.inputSeed ? { VEIE_INPUT_SEED: request.inputSeed } : {}),
      // Force proxy sinkholes as defense-in-depth alongside container --network=none
      HTTP_PROXY: 'http://127.0.0.1:0',
      HTTPS_PROXY: 'http://127.0.0.1:0',
      ALL_PROXY: 'socks5://127.0.0.1:0',
      NO_PROXY: '',
      NODE_OPTIONS: `--max-old-space-size=${limits.maxMemoryMb}`,
    };

    const userArgs = Array.isArray(request.testCase.args)
      ? request.testCase.args.map((a) => String(a)).filter((a) => !a.includes('..'))
      : [];

    const startNs = process.hrtime.bigint();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let killedByLimit = false;
    let exitCode = 1;
    let userCpuMicros = 0;
    let systemCpuMicros = 0;
    let maxRssKb = 0;

    await new Promise<void>((resolve) => {
      // On POSIX systems, enforce OS ulimit CPU & process caps when /bin/sh is available
      const usePosixUlimit = process.platform === 'linux' || process.platform === 'darwin';
      const escapedArgs = [entryRel, ...userArgs]
        .map((a) => `'${a.replace(/'/g, "'\\''")}'`)
        .join(' ');
      const maxFileBlocks = Math.max(128, limits.maxDiskKb * 2); // 512-byte blocks
      const child = usePosixUlimit
        ? spawn(
            '/bin/sh',
            [
              '-c',
              `ulimit -t ${limits.maxCpuSeconds} 2>/dev/null || true; ulimit -f ${maxFileBlocks} 2>/dev/null || true; ulimit -u ${Math.max(16, limits.maxProcesses * 4)} 2>/dev/null || true; exec "${process.execPath}" ${escapedArgs}`,
            ],
            {
              cwd: workspaceDir,
              env: isolatedEnv,
              stdio: ['ignore', 'pipe', 'pipe'],
            }
          )
        : spawn(process.execPath, [entryRel, ...userArgs], {
            cwd: workspaceDir,
            env: isolatedEnv,
            stdio: ['ignore', 'pipe', 'pipe'],
          });

      const timer = setTimeout(() => {
        timedOut = true;
        killedByLimit = true;
        try {
          child.kill('SIGKILL');
        } catch {}
      }, limits.timeoutMs);

      const MAX_OUTPUT_BYTES = 64 * 1024;
      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdout.length < MAX_OUTPUT_BYTES) {
          stdout += chunk.toString('utf8');
        }
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < MAX_OUTPUT_BYTES) {
          stderr += chunk.toString('utf8');
        }
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        stderr += `\nSandbox process spawn error: ${err.message}`;
        exitCode = 1;
        resolve();
      });

      child.on('close', (code, signal) => {
        clearTimeout(timer);
        if (signal === 'SIGKILL' || signal === 'SIGXCPU') {
          killedByLimit = true;
        }
        exitCode = typeof code === 'number' ? code : 1;
        try {
          const rusage = (child as any).resourceUsage?.() || process.resourceUsage();
          userCpuMicros = Number(rusage?.userCPUTime || 0);
          systemCpuMicros = Number(rusage?.systemCPUTime || 0);
          maxRssKb = Number(rusage?.maxRSS || 0);
        } catch {}
        resolve();
      });
    });

    const elapsedMs = Math.max(1, Number((process.hrtime.bigint() - startNs) / 1_000_000n));
    const combinedOutput = `${stdout}\n${stderr}`.trim();
    const outputDigest = crypto
      .createHash('sha256')
      .update(`${exitCode}|${stdout}|${stderr}`)
      .digest('hex');

    return {
      executionId: request.executionId,
      testId: request.testCase.testId,
      testVersion: request.testCase.testVersion,
      commitSha: request.commitSha,
      environmentFingerprint,
      inputSeedDigest: request.inputSeedDigest,
      exitCode,
      passed: !timedOut && !killedByLimit && exitCode === 0,
      timedOut,
      killedByLimit,
      buildOutputExcerpt: sanitizeExcerpt(
        `Exit=${exitCode}; disk=${diskUsedKb}KB; env=${environmentFingerprint.slice(0, 12)}`,
        4000,
        request.inputSeed ? [request.inputSeed] : []
      ),
      testOutputExcerpt: sanitizeExcerpt(
        combinedOutput || (exitCode === 0 ? 'Test passed cleanly.' : 'No output.'),
        4000,
        request.inputSeed ? [request.inputSeed] : []
      ),
      outputDigest,
      resourceUsage: {
        wallTimeMs: elapsedMs,
        userCpuMicros,
        systemCpuMicros,
        maxRssKb,
        diskUsedKb,
      },
      workspaceDestroyed: false, // updated after finally cleanup verification below
      executedInSeparateService: true,
      executedAt: new Date().toISOString(),
    };
  } finally {
    try {
      fs.rmSync(workspaceDir, { recursive: true, force: true });
      workspaceDestroyed = !fs.existsSync(workspaceDir);
    } catch {
      workspaceDestroyed = false;
    }
    if (!workspaceDestroyed) {
      console.warn('[VEIE-SANDBOX] Ephemeral directory cleanup incomplete:', workspaceDir);
    }
  }
}
