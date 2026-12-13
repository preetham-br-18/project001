import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isDynamicImportError, retryDynamicImport } from '../components/ResilientLazy.tsx';

describe('Resilient dynamic module loading', () => {
  it('detects dynamic module fetch errors reliably', () => {
    assert.equal(
      isDynamicImportError(new TypeError('Failed to fetch dynamically imported module: https://example.com/src/components/Hero3DScene.tsx')),
      true
    );
    assert.equal(isDynamicImportError('Outdated Optimize Dep'), true);
    assert.equal(isDynamicImportError(new Error('Some unrelated error')), false);
  });

  it('retries transient dynamic import failures and resolves when a retry succeeds', async () => {
    let attempts = 0;
    const mod = await retryDynamicImport(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new TypeError('Failed to fetch dynamically imported module: /src/components/Hero3DScene.tsx');
        }
        return { default: 'Hero3DScene' };
      },
      2,
      5
    );
    assert.equal(attempts, 3);
    assert.equal(mod.default, 'Hero3DScene');
  });

  it('rethrows after exhausting retries so ErrorBoundary can render static fallback', async () => {
    let attempts = 0;
    await assert.rejects(
      () =>
        retryDynamicImport(
          async () => {
            attempts += 1;
            throw new TypeError('Failed to fetch dynamically imported module');
          },
          2,
          5
        ),
      /Failed to fetch dynamically imported module/
    );
    assert.equal(attempts, 3);
  });
});
