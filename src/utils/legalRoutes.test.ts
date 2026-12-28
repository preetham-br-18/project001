import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isLegalAppTab,
  isProtectedAppTab,
  parseOfficialRoute,
} from './storeRouting.ts';
import { ROUTE_SEO_META } from './seo.ts';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

describe('Legal routes, SEO metadata, and Footer invariants', () => {
  it('parses all three legal policy routes as public, non-protected tabs', () => {
    const cases: Array<{ path: string; expected: 'privacy-policy' | 'terms-and-conditions' | 'refund-policy' }> = [
      { path: '/privacy-policy', expected: 'privacy-policy' },
      { path: '/privacy-policy/', expected: 'privacy-policy' },
      { path: '/terms-and-conditions', expected: 'terms-and-conditions' },
      { path: '/terms-and-conditions/', expected: 'terms-and-conditions' },
      { path: '/refund-policy', expected: 'refund-policy' },
      { path: '/refund-policy/', expected: 'refund-policy' },
    ];

    for (const c of cases) {
      const parsed = parseOfficialRoute(c.path, '');
      assert.equal(parsed.tab, c.expected);
      assert.equal(isLegalAppTab(parsed.tab), true);
      assert.equal(isProtectedAppTab(parsed.tab), false);
    }

    assert.equal(isLegalAppTab('home'), false);
    assert.equal(isLegalAppTab('dashboard'), false);
  });

  it('defines distinct SEO titles and descriptions for each legal route', () => {
    const tabs: Array<'privacy-policy' | 'terms-and-conditions' | 'refund-policy'> = [
      'privacy-policy',
      'terms-and-conditions',
      'refund-policy',
    ];
    for (const tab of tabs) {
      const meta = ROUTE_SEO_META[tab];
      assert.ok(meta.title.includes('VirIntern'));
      assert.ok(meta.description.length >= 100 && meta.description.length <= 165);
      assert.equal(meta.canonicalPath, `/${tab}`);
    }
  });

  it('renders only a single site <footer> across the entire src/ tree', () => {
    const footerMatches: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/\.(ts|tsx)$/i.test(entry.name) && !entry.name.endsWith('.test.ts')) {
          const content = fs.readFileSync(full, 'utf8');
          if (/<footer[\s>]/.test(content)) {
            footerMatches.push(path.relative(repoRoot, full));
          }
        }
      }
    };
    walk(path.join(repoRoot, 'src'));
    assert.deepEqual(footerMatches, [path.join('src', 'components', 'Footer.tsx')]);

    const appSource = fs.readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');
    const mountedCount = (appSource.match(/<Footer[\s/>]/g) || []).length;
    assert.equal(mountedCount, 1);
  });

  it('includes support email mailto link, legal links, and owner placeholders without exposing secrets', () => {
    const footerCode = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Footer.tsx'), 'utf8');
    const legalCode = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'LegalPages.tsx'), 'utf8');

    assert.ok(footerCode.includes('VirIntern.in@gmail.com'));
    assert.ok(footerCode.includes('mailto:'));
    assert.ok(footerCode.includes('/privacy-policy'));
    assert.ok(footerCode.includes('/terms-and-conditions'));
    assert.ok(footerCode.includes('/refund-policy'));
    assert.ok(footerCode.includes('About Us'));
    assert.ok(footerCode.includes('Explore Internships'));
    assert.ok(footerCode.includes('Contact Us'));

    assert.ok(legalCode.includes('Firebase Authentication'));
    assert.ok(legalCode.includes('Cloud Firestore'));
    assert.ok(legalCode.includes('Google Sign-In'));
    assert.ok(legalCode.includes('Razorpay'));
    assert.ok(legalCode.includes('does not guarantee a job'));
    assert.ok(legalCode.includes('OwnerPlaceholder'));
    assert.ok(footerCode.includes("VIRINTERN_WEBSITE_URL = 'https://virintern.in'"));
    assert.ok(footerCode.includes('https://virintern.in'));
    assert.ok(!/virintern\.vercel\.app/i.test(footerCode + legalCode));
    assert.ok(legalCode.includes('VirIntern.in'));
    assert.ok(footerCode.includes('MSME Registered Enterprise'));
    assert.ok(footerCode.includes('Udyam Registration Number:'));
    assert.ok(footerCode.includes('Verify Registration'));
    assert.ok(footerCode.includes('https://udyamregistration.gov.in/Udyam_Verify.aspx'));
    assert.ok(footerCode.includes('/assets/msme-logo.png'));
    assert.ok(!footerCode.includes('INSERT ACTUAL NUMBER'));
    assert.ok(fs.existsSync(path.join(repoRoot, 'public', 'assets', 'msme-logo.png')));

    const rulesCode = fs.readFileSync(path.join(repoRoot, 'firestore.rules'), 'utf8');
    assert.ok(rulesCode.includes("allow get: if settingId == 'global' || isAuthenticated();"));
    let depth = 0;
    for (const ch of rulesCode) {
      if (ch === '{') depth++;
      if (ch === '}') depth--;
      assert.ok(depth >= 0, 'Unmatched closing brace in firestore.rules');
    }
    assert.equal(depth, 0, 'Unbalanced braces in firestore.rules');

    assert.ok(!/rzp_(?:test|live)_/i.test(footerCode + legalCode));
    assert.ok(!/AIzaSy/i.test(footerCode + legalCode));
  });
});
