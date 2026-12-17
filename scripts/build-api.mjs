import fs from 'fs';
import path from 'path';
import { build } from 'esbuild';

const rootDir = process.cwd();
const entryPoint = path.resolve(rootDir, 'src', 'vercel', 'apiEntry.ts');
const outFile = path.resolve(rootDir, 'api', 'index.mjs');

async function buildVercelApi() {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  await build({
    entryPoints: [entryPoint],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    packages: 'external',
    outfile: outFile,
    sourcemap: false,
    logLevel: 'info',
  });

  const compiled = fs.readFileSync(outFile, 'utf8');

  // Ensure no runtime imports of raw .ts files or dev-only Vite modules leak into the serverless output
  const rawTsImportMatch = compiled.match(/(?:import|from)\s+['"][^'"]+\.ts['"]/);
  if (rawTsImportMatch) {
    throw new Error(
      `Invalid serverless bundle: unexpected .ts import found (${rawTsImportMatch[0]}).`
    );
  }

  if (/\bfrom\s+['"]vite['"]/.test(compiled)) {
    throw new Error('Invalid serverless bundle: dev-only "vite" dependency leaked into api/index.mjs.');
  }

  const sizeKb = (Buffer.byteLength(compiled, 'utf8') / 1024).toFixed(1);
  console.log(`[build-api] Built self-contained ESM serverless bundle at api/index.mjs (${sizeKb} KB)`);
}

buildVercelApi().catch((err) => {
  console.error('[build-api] Failed to bundle Vercel API entrypoint:', err);
  process.exit(1);
});
