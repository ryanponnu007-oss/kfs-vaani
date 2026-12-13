'use strict';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import serverMod from '../server.js';

const { createApp } = serverMod;

async function assertNoHorizontalOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth
  }));
  assert.ok(
    dims.scrollWidth <= dims.clientWidth + 1,
    `Horizontal overflow detected (${label}): scrollWidth=${dims.scrollWidth} > clientWidth=${dims.clientWidth}`
  );
}

async function runViewportE2E(browser, baseUrl, viewport) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
  // Fulfill external font/CDN requests immediately so headless Chromium never stalls on external CDNs
  await context.route(/^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|cdnjs\.cloudflare\.com)\//, route =>
    route.fulfill({ status: 200, contentType: 'text/css', body: '' })
  );
  await context.route(url => url.href === `${baseUrl}/` || url.href === baseUrl, async route => {
    const response = await route.fetch();
    const html = (await response.text()).replace(/\s+integrity="[^"]*"/g, '');
    await route.fulfill({ response, body: html });
  });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', err => {
    pageErrors.push(err.message);
  });

  try {
    // -----------------------------------------------------------------------
    // SCREEN 1: Language Switching & Required Audio Consent
    // -----------------------------------------------------------------------
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.toggle-control');
    await assertNoHorizontalOverflow(page, `${viewport.name}-S1`);

    await page.click('[data-lang="ml"]');
    assert.match(await page.textContent('#header-screen-badge'), /ഘട്ടം 1\/5/);
    assert.match(await page.textContent('#s1-rbi-rights-card'), /പ്രധാന RBI അവകാശങ്ങളും|5,000/);

    await page.click('[data-lang="hi"]');
    assert.match(await page.textContent('#header-screen-badge'), /चरण 1\/5/);
    assert.match(await page.textContent('#s1-rbi-rights-card'), /उधारकर्ता के निधन पर|14448/);

    await page.click('[data-lang="ta"]');
    assert.match(await page.textContent('#header-screen-badge'), /படி 1\/5/);
    assert.match(await page.textContent('#s1-rbi-rights-card'), /கடன் வாங்கியவர் மரணமடைந்தால்|14448/);

    await page.click('[data-lang="en"]');
    assert.match(await page.textContent('#header-screen-badge'), /Screen 1\/5/);
    assert.ok(await page.locator('#s1-listen-consent-btn').isVisible());
    assert.match(await page.textContent('#s1-rbi-rights-card'), /Borrower Demise|5,000\/day|14448/);

    // Toggle silent demo mode in Inspector so headless browser audio fetches/autoplay never interfere
    await page.click('#toggle-inspector-btn');
    await page.check('#global-mute-toggle');
    await page.click('#toggle-inspector-btn');

    assert.equal(await page.isDisabled('#start-btn'), true);
    await page.click('.toggle-control');
    assert.equal(await page.isDisabled('#start-btn'), false);
    await page.click('#start-btn');

    // -----------------------------------------------------------------------
    // SCREEN 2: 4 KFS Cards, RBI IRR APR Strip, FOIR Debt-Burden Alert
    // -----------------------------------------------------------------------
    await page.waitForSelector('#kfs-card-loan');
    await assertNoHorizontalOverflow(page, `${viewport.name}-S2`);

    const s2Text = await page.textContent('#screen-container');
    assert.match(s2Text, /50,000/);
    assert.match(s2Text, /3,000/);
    assert.match(s2Text, /47,000/);
    assert.match(s2Text, /4,600/);
    assert.match(s2Text, /18\.5%/);
    assert.match(s2Text, /30\.78%/);
    assert.match(s2Text, /APR Mismatch Warning/i);

    // Interactive 50% FOIR Debt-Burden Alert check
    await page.fill('#foir-income-input', '8000');
    await page.waitForFunction(() => document.getElementById('foir-strip')?.classList.contains('alert'));
    assert.match(await page.textContent('#foir-strip'), /50% FOIR Debt-Burden Alert/);
    await page.fill('#foir-income-input', '15000');
    await page.waitForFunction(() => !document.getElementById('foir-strip')?.classList.contains('alert'));

    await page.click('#s2-continue-btn');

    // -----------------------------------------------------------------------
    // SCREEN 3: 5-Day Delay Fix + Quick Chips + New RBI FAQs
    // -----------------------------------------------------------------------
    await page.waitForSelector('#qa-text-input');
    await assertNoHorizontalOverflow(page, `${viewport.name}-S3`);
    assert.equal(await page.getAttribute('#mic-speak-btn', 'aria-label'), 'Tap to Speak');
    assert.equal(await page.getAttribute('#mic-speak-btn', 'title'), 'Tap to Speak');

    await page.fill('#qa-text-input', 'what if I miss 5 days');
    await page.click('#qa-send-btn');
    await page.waitForFunction(() => (document.getElementById('qa-response-area')?.textContent || '').includes('₹750'));
    const lateThreadText = await page.textContent('#qa-response-area');
    assert.match(lateThreadText, /5 days × ₹150 = ₹750/);

    // Click non-escalation quick chips (3 days late, 5 days late, foreclosure, cooling-off)
    const nonEscChips = await page.locator('.qa-chip:not(.qa-chip-esc)').count();
    assert.ok(nonEscChips >= 4, `Expected >=4 non-escalation chips, got ${nonEscChips}`);
    await page.locator('.qa-chip:not(.qa-chip-esc)').nth(2).click(); // Foreclosure
    await page.waitForFunction(() => document.querySelectorAll('#qa-response-area .qa-result-card').length >= 2);
    await page.locator('.qa-chip:not(.qa-chip-esc)').nth(3).click(); // Cooling-off
    await page.waitForFunction(() => document.querySelectorAll('#qa-response-area .qa-result-card').length >= 3);

    // Test Privacy FAQ
    await page.fill('#qa-text-input', 'Can the app access my contacts or photos privacy?');
    await page.click('#qa-send-btn');
    await page.waitForFunction(() => (document.getElementById('qa-response-area')?.textContent || '').includes('RBI Anti-Snooping Privacy'));

    await page.click('#s3-continue-btn');

    // -----------------------------------------------------------------------
    // SCREEN 4 (Path A - Pass): Teach-Back 47000 & 450 -> PROCEED_TO_ESIGN
    // -----------------------------------------------------------------------
    await page.waitForSelector('#s4-teachback-input');
    await assertNoHorizontalOverflow(page, `${viewport.name}-S4`);

    // Screen 4 placeholders must NOT leak expected answers 47000 / 4600 / 150
    const q1Placeholder = await page.getAttribute('#s4-teachback-input', 'placeholder');
    assert.doesNotMatch(q1Placeholder || '', /47000|47,000/);
    const sumPlaceholder = await page.getAttribute('#s4-summary-input', 'placeholder');
    assert.doesNotMatch(sumPlaceholder || '', /47000|4600|150/);

    await page.fill('#s4-teachback-input', '47000');
    await page.click('#s4-teachback-send');
    await page.waitForSelector('#scenario-feedback-box .feedback-success');
    assert.equal(await page.isDisabled('#s4-continue-btn'), false);
    await page.click('#s4-continue-btn');

    await page.waitForFunction(() => (document.querySelector('#screen-container')?.textContent || '').includes('Question 2'));
    // Test toggling Anti-Coercion Yes -> No cleanly resets hold flag
    await page.click('#s4-coercion-yes-btn');
    await page.click('#s4-coercion-no-btn');
    assert.equal(await page.evaluate(() => document.getElementById('s4-coercion-no-btn')?.classList.contains('selected')), true);
    await page.fill('#s4-teachback-input', '450');
    await page.click('#s4-teachback-send');
    await page.waitForSelector('#scenario-feedback-box .feedback-success');
    await page.click('#s4-continue-btn');

    // -----------------------------------------------------------------------
    // SCREEN 5 (Path A): PROCEED_TO_ESIGN, SHA-256 Integrity, QR Receipt, ROI Tab
    // -----------------------------------------------------------------------
    await page.waitForSelector('#final-record-json-code');
    await assertNoHorizontalOverflow(page, `${viewport.name}-S5-Pass`);
    assert.ok(await page.locator('#s5-listen-status-btn').isVisible());

    const s5Text = await page.textContent('#screen-container');
    assert.match(s5Text, /PROCEED_TO_ESIGN/);
    assert.equal(await page.isDisabled('#proceed-esign-btn'), false);

    // Wait for server audit persist & QR image render
    await page.waitForFunction(() => (document.getElementById('audit-persist-status')?.textContent || '').includes('Persisted to server audit file'));
    await page.click('#verify-integrity-btn');
    await page.waitForSelector('#integrity-verify-result .integrity-verify-box');
    const verifyText = await page.textContent('#integrity-verify-result');
    assert.match(verifyText, /SHA-256 Integrity Verified/);
    assert.match(verifyText, /sha256-[a-f0-9]{64}/);

    // Check QR Code <img> rendered + Take-Home Receipt page loads cleanly
    await page.waitForFunction(() => {
      const img = document.getElementById('s5-qr-img');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    });
    const receiptHref = await page.getAttribute('#s5-receipt-link', 'href');
    assert.match(receiptHref, /^\/receipt\/KFS-VNI-/);

    const receiptPage = await context.newPage();
    receiptPage.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    receiptPage.on('pageerror', err => pageErrors.push(err.message));
    await receiptPage.goto(`${baseUrl}${receiptHref}`, { waitUntil: 'domcontentloaded' });
    const receiptBody = await receiptPage.textContent('body');
    assert.match(receiptBody, /KFS Vaani — Borrower Take-Home Receipt/);
    assert.match(receiptBody, /₹47,000/);
    assert.match(receiptBody, /PROCEED_TO_ESIGN/);
    await receiptPage.close();

    // Check Lender ROI tab in Judge Inspector
    await page.click('#toggle-inspector-btn');
    await page.click('[data-tab="lender-roi"]');
    await page.waitForSelector('#inspector-roi-pane');
    const roiText = await page.textContent('#inspector-roi-pane');
    assert.match(roiText, /₹10/);
    assert.match(roiText, /₹75/);
    await assertNoHorizontalOverflow(page, `${viewport.name}-Inspector-ROI`);
    await page.click('#toggle-inspector-btn');

    // -----------------------------------------------------------------------
    // SCREEN 4 -> 5 (Path B - 2-Miss Escalation): HOLD_FOR_HUMAN_AGENT
    // -----------------------------------------------------------------------
    await page.click('#restart-flow-btn');
    await page.waitForSelector('.toggle-control');
    await page.click('[data-lang="en"]');
    await page.click('.toggle-control');
    await page.click('#start-btn');

    await page.waitForSelector('#s2-continue-btn');
    await page.click('#s2-continue-btn');
    await page.waitForSelector('#s3-continue-btn');
    await page.click('#s3-continue-btn');

    // Miss Q1 twice using wrong numeric answers
    await page.waitForSelector('#s4-teachback-input');
    await page.fill('#s4-teachback-input', '10000');
    await page.click('#s4-teachback-send');
    await page.waitForSelector('#scenario-feedback-box .feedback-retry');
    assert.equal(await page.isDisabled('#s4-continue-btn'), true);

    await page.fill('#s4-teachback-input', '12000');
    await page.click('#s4-teachback-send');
    await page.waitForSelector('#scenario-feedback-box .feedback-escalate');
    assert.equal(await page.isDisabled('#s4-continue-btn'), false); // Non-blocking!
    await page.click('#s4-continue-btn');

    // Pass Q2 normally
    await page.waitForFunction(() => (document.querySelector('#screen-container')?.textContent || '').includes('Question 2'));
    await page.fill('#s4-teachback-input', '450');
    await page.click('#s4-teachback-send');
    await page.waitForSelector('#scenario-feedback-box .feedback-success');
    await page.click('#s4-continue-btn');

    // Verify Screen 5 HOLD_FOR_HUMAN_AGENT & disabled e-Sign + SHA-256 verification
    await page.waitForSelector('#human-handoff-notice');
    await assertNoHorizontalOverflow(page, `${viewport.name}-S5-Hold`);
    const holdText = await page.textContent('#screen-container');
    assert.match(holdText, /HOLD_FOR_HUMAN_AGENT/);
    assert.equal(await page.isDisabled('#proceed-esign-btn'), true);

    await page.click('#verify-integrity-btn');
    await page.waitForSelector('#integrity-verify-result .integrity-verify-box');
    assert.match(await page.textContent('#integrity-verify-result'), /SHA-256 Integrity Verified/);

    // -----------------------------------------------------------------------
    // Path C: Malayalam (ml) Localization on Screen 2, #apr-speak-btn & Screen 4
    // -----------------------------------------------------------------------
    await page.click('#restart-flow-btn');
    await page.waitForSelector('.toggle-control');
    await page.click('[data-lang="ml"]');
    await page.click('.toggle-control');
    await page.click('#start-btn');

    await page.waitForSelector('#apr-speak-btn');
    await assertNoHorizontalOverflow(page, `${viewport.name}-ML-S2`);
    const mlS2Text = await page.textContent('#screen-container');
    assert.match(mlS2Text, /യഥാർത്ഥ RBI APR \(IRR\):/);
    assert.match(mlS2Text, /APR വ്യത്യാസ മുന്നറിയിപ്പ്:/);
    assert.match(mlS2Text, /പരാതി പരിഹാര ഓഫീസർ/);
    assert.match(mlS2Text, /FOIR കടബാധ്യതാ പരിശോധന/);
    assert.match(mlS2Text, /\/ദിവസം/);
    assert.match(mlS2Text, /പൂജ്യം/);
    assert.doesNotMatch(mlS2Text, /APR Mismatch Warning:|FOIR Debt-Burden Check|GRO & 30-Day RB-IOS Escalation/);

    // Spy AudioEngine.speak and verify #apr-speak-btn calls it with 'ml-IN'
    await page.evaluate(() => {
      window.__spokenCalls = [];
      const origSpeak = window.AudioEngine.speak.bind(window.AudioEngine);
      window.AudioEngine.speak = function(text, lang) {
        window.__spokenCalls.push({ text, lang });
        return origSpeak(text, lang);
      };
    });
    await page.click('#apr-speak-btn');
    const aprCalls = await page.evaluate(() => window.__spokenCalls || []);
    assert.ok(aprCalls.length >= 1, 'Expected #apr-speak-btn to call AudioEngine.speak');
    assert.equal(aprCalls[aprCalls.length - 1].lang, 'ml-IN');
    assert.match(aprCalls[aprCalls.length - 1].text, /മുപ്പത് ദശാംശം ഏഴ് എട്ട്/);

    // Jump to Screen 4 in Malayalam and verify teach-back & anti-coercion UI are localized
    await page.click('#s2-continue-btn');
    await page.waitForSelector('#s3-continue-btn');
    await page.click('#s3-continue-btn');
    await page.waitForSelector('#s4-teachback-input');
    const mlS4Q1Text = await page.textContent('#screen-container');
    assert.match(mlS4Q1Text, /വോയ്സ് ടീച്ച്-ബാക്ക്/);
    assert.match(mlS4Q1Text, /1-വാചക വോയ്സ് ടീച്ച്-ബാക്ക്/);
    assert.doesNotMatch(mlS4Q1Text, /Voice Teach-Back \(Speak or Type Amount\)|Quick 1-Sentence Spoken Teach-Back/);

    await page.fill('#s4-teachback-input', '47000');
    await page.click('#s4-teachback-send');
    await page.waitForSelector('#scenario-feedback-box .feedback-success');
    await page.click('#s4-continue-btn');
    await page.waitForSelector('#s4-coercion-box');
    const mlS4Q2Text = await page.textContent('#screen-container');
    assert.match(mlS4Q2Text, /സമ്മർദ്ദ-വിരുദ്ധ/);
    assert.doesNotMatch(mlS4Q2Text, /Anti-Coercion & Fair-Lending Check|No, I understand & consent freely/);

    assert.deepEqual(consoleErrors, [], `Console errors in ${viewport.name}: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageErrors, [], `Page errors in ${viewport.name}: ${pageErrors.join('; ')}`);
    console.log(`✔ E2E passed cleanly on ${viewport.name} (${viewport.width}x${viewport.height})`);
  } finally {
    await context.close();
  }
}

async function main() {
  const savedGemini = process.env.GEMINI_API_KEY;
  const savedSarvam = process.env.SARVAM_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.SARVAM_API_KEY;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kfs-vaani-e2e-'));
  const app = createApp({
    dataDir: tmpDir,
    isGeminiConfigured: () => false,
    isSarvamConfigured: () => false
  });

  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  let browser;
  try {
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({ headless: true });

    await runViewportE2E(browser, baseUrl, { name: 'Desktop', width: 1280, height: 800 });
    await runViewportE2E(browser, baseUrl, { name: 'Mobile', width: 390, height: 844 });
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (savedGemini !== undefined) process.env.GEMINI_API_KEY = savedGemini;
    if (savedSarvam !== undefined) process.env.SARVAM_API_KEY = savedSarvam;
  }
}

main().catch(err => {
  console.error('E2E Test Failed:', err);
  process.exit(1);
});
