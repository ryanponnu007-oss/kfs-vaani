'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const kfsData = require('../kfs-data.js');
const QAEngine = require('../qa-engine.js');
const appModule = require('../app.js');
const { createApp, validateAgentNumbers } = require('../server.js');

// =========================================================================
// 1. Original Screen 3 Intents (Preservation / Non-Regression)
// =========================================================================
test('Original Screen 3 intents remain deterministic and accurate across languages', () => {
  kfsData.setActiveKFS(kfsData.LENDER_KFS_DATA);

  // 3 days late
  const r3 = QAEngine.processQuery('What if my EMI is 3 days late?', 'en');
  assert.equal(r3.handler, 'LATE_PAYMENT_CALCULATOR');
  assert.equal(r3.extracted_days, 3);
  assert.equal(r3.calculation.totalLateFee, 450);
  assert.equal(r3.calculation.formula, '3 days × ₹150 = ₹450');

  // Malayalam 3 days spoken words preserved
  const r3Ml = QAEngine.processQuery('തവണ 3 ദിവസം വൈകിയാൽ എത്ര ഫീസ്?', 'ml');
  assert.equal(r3Ml.extracted_days, 3);
  assert.equal(r3Ml.calculation.totalLateFee, 450);
  assert.match(r3Ml.spoken_text, /നാനൂറ്റമ്പത് രൂപ/);

  // Tamil 3 days spoken words preserved
  const r3Ta = QAEngine.processQuery('தவணை 3 நாட்கள் தாமதமானால் அபராதம் என்ன?', 'ta');
  assert.equal(r3Ta.extracted_days, 3);
  assert.equal(r3Ta.calculation.totalLateFee, 450);
  assert.match(r3Ta.spoken_text, /நானூற்று ஐம்பது ரூபாய்/);

  // 5 days late
  const r5 = QAEngine.processQuery('What if I am 5 days late?', 'en');
  assert.equal(r5.extracted_days, 5);
  assert.equal(r5.calculation.totalLateFee, 750);

  // Foreclosure ₹0
  const fc = QAEngine.processQuery('Can I close loan early? Any fee?', 'en');
  assert.equal(fc.handler, 'APPROVED_FAQ_LOOKUP');
  assert.equal(fc.matched_intent, 'foreclosure_inquiry');
  assert.match(fc.headline, /₹0/);

  // Cooling-off (including Tamil chip containing "நாட்கள்"!)
  for (const [lang, chip] of [
    ['en', 'What is cooling-off period?'],
    ['ml', 'കൂളിംഗ് ഓഫ് (റദ്ദാക്കൽ) കാലാവധി എത്ര?'],
    ['hi', 'कूलिंग-ऑफ अवधि क्या है?'],
    ['ta', 'கூலிங்-ஆஃப் (ரத்து செய்யும்) அவகாசம் எத்தனை நாட்கள்?']
  ]) {
    const co = QAEngine.processQuery(chip, lang);
    assert.equal(co.handler, 'APPROVED_FAQ_LOOKUP', `Cooling failed for ${lang}`);
    assert.equal(co.matched_intent, 'cooling_off_inquiry', `Cooling intent mismatch for ${lang}`);
  }

  // Processing fee / Net Disbursed
  const pf = QAEngine.processQuery('Why is processing fee cut from bank transfer?', 'en');
  assert.equal(pf.handler, 'APPROVED_FAQ_LOOKUP');
  assert.equal(pf.matched_intent, 'disbursal_breakup_inquiry');

  // Out-of-scope escalation chips (must NEVER hit APR FAQ)
  for (const [lang, chip] of [
    ['en', 'Can you waive my interest rate?'],
    ['ml', 'എനിക്ക് പലിശ കുറച്ചു തരാൻ പറ്റുമോ?'],
    ['hi', 'क्या ब्याज दर कम हो सकती है?'],
    ['ta', 'வட்டி விகிதத்தை குறைக்க முடியுமா?']
  ]) {
    const esc = QAEngine.processQuery(chip, lang);
    assert.equal(esc.handler, 'OUT_OF_SCOPE_ESCALATION', `Escalation failed for ${lang}`);
    assert.equal(esc.is_escalation, true);
  }
});

// =========================================================================
// 2. Regression Fixes: "5 days delay -> 3 days" & word-boundary safety
// =========================================================================
test('Fixes 5 days delay bug, vernacular spelling variants, and word boundaries', () => {
  const miss5 = QAEngine.processQuery('what if I miss 5 days', 'en');
  assert.equal(miss5.extracted_days, 5);
  assert.equal(miss5.calculation.totalLateFee, 750);

  const fail5 = QAEngine.processQuery('5 days I failed to pay', 'en');
  assert.equal(fail5.extracted_days, 5);
  assert.equal(fail5.calculation.totalLateFee, 750);

  const wordFive = QAEngine.processQuery('five days delay', 'en');
  assert.equal(wordFive.extracted_days, 5);
  assert.equal(wordFive.calculation.totalLateFee, 750);

  const mlAnchu = QAEngine.processQuery('അഞ്ചു ദിവസം വൈകിയാൽ', 'ml');
  assert.equal(mlAnchu.extracted_days, 5);
  assert.equal(mlAnchu.calculation.totalLateFee, 750);

  const hiPaanch = QAEngine.processQuery('पाँच दिन लेट', 'hi');
  assert.equal(hiPaanch.extracted_days, 5);
  assert.equal(hiPaanch.calculation.totalLateFee, 750);

  const fifteen = QAEngine.processQuery('fifteen days delay', 'en');
  assert.equal(fifteen.extracted_days, 15);
  assert.equal(fifteen.calculation.totalLateFee, 2250);

  const manglish = QAEngine.processQuery('anchu divasam vaikiyal', 'ml');
  assert.equal(manglish.extracted_days, 5);
  assert.equal(manglish.calculation.totalLateFee, 750);

  const hinglish = QAEngine.processQuery('5 din miss ho gaya toh kya hoga?', 'hi');
  assert.equal(hinglish.extracted_days, 5);
  assert.equal(hinglish.calculation.totalLateFee, 750);

  const weekDelay = QAEngine.processQuery('delayed by a week', 'en');
  assert.equal(weekDelay.extracted_days, 7);
  assert.equal(weekDelay.calculation.totalLateFee, 1050);

  // Critical word-boundary regression: "someone" must NOT match "one" -> 1, and must NOT default to 3!
  const someoneLate = QAEngine.processQuery('someone asked about late fee', 'en');
  assert.equal(someoneLate.handler, 'LATE_PAYMENT_CALCULATOR');
  assert.equal(someoneLate.matched_intent, 'late_fee_needs_days');
  assert.equal(someoneLate.needs_clarification, true);
  assert.equal(someoneLate.extracted_days, null);
  assert.equal(someoneLate.calculation, null);
});

// =========================================================================
// 3. New Verified KFS Field Handlers & Multi-Loan Calculator
// =========================================================================
test('Verified KFS handlers cover APR, Total Repayable, First EMI Date, Bank/Mode, and Multi-Loan', () => {
  const apr = QAEngine.processQuery('What is the APR or interest rate?', 'en');
  assert.equal(apr.matched_intent, 'apr_inquiry');
  assert.match(apr.headline, /18\.5% p\.a\./);

  const emi = QAEngine.processQuery('What is my monthly EMI and total repayable amount?', 'en');
  assert.equal(emi.matched_intent, 'emi_total_repayable_inquiry');
  assert.match(emi.display_text, /55,200/);

  // Closing loan with interest / total amount must run BEFORE foreclosure_inquiry
  const closeWithInt = QAEngine.processQuery(
    'if I take 50,000 loan, total amount after closing the loan with interest',
    'en'
  );
  assert.equal(closeWithInt.handler, 'APPROVED_FAQ_LOOKUP');
  assert.equal(closeWithInt.matched_intent, 'emi_total_repayable_inquiry');
  assert.match(closeWithInt.display_text, /55,200/);
  assert.match(closeWithInt.display_text, /5,200/);
  assert.match(closeWithInt.display_text, /8,200/);
  assert.equal(closeWithInt.calculation.total_repayable, 55200);
  assert.equal(closeWithInt.calculation.total_interest, 5200);
  assert.equal(closeWithInt.calculation.total_credit_cost, 8200);

  for (const lc of ['ml', 'hi', 'ta']) {
    const locRes = QAEngine.processQuery(
      'if I take 50,000 loan, total amount after closing the loan with interest',
      lc
    );
    assert.equal(locRes.matched_intent, 'emi_total_repayable_inquiry');
    assert.match(locRes.display_text, /55,200/);
    assert.match(locRes.display_text, /5,200/);
    assert.match(locRes.display_text, /8,200/);
  }

  // Regular foreclosure query without total amount/interest still maps to foreclosure_inquiry
  const regForeclose = QAEngine.processQuery('Can I close loan early? Any fee?', 'en');
  assert.equal(regForeclose.matched_intent, 'foreclosure_inquiry');

  const firstEmi = QAEngine.processQuery('When is my first EMI date?', 'en');
  assert.equal(firstEmi.matched_intent, 'first_emi_date_inquiry');
  assert.match(firstEmi.headline, /05-Jan-2027/);

  const bank = QAEngine.processQuery('Which bank account and IMPS mode?', 'en');
  assert.equal(bank.matched_intent, 'disbursal_bank_inquiry');
  assert.match(bank.headline, /4921/);
  assert.match(bank.display_text, /IMPS/);

  const summary = kfsData.calculateLoanSummary(kfsData.LENDER_KFS_DATA);
  assert.equal(summary.total_repayable, 55200);
  assert.equal(summary.total_credit_cost, 8200);

  // Multi-loan switching: Suresh Kumar (₹25,000, ₹100/day late fee)
  const sureshKfs = kfsData.SAMPLE_KFS_PROFILES[1];
  const sureshLate5 = QAEngine.processQuery('5 days late', 'en', sureshKfs);
  assert.equal(sureshLate5.calculation.totalLateFee, 500);
  assert.equal(sureshLate5.calculation.ratePerDay, 100);
});

// =========================================================================
// 4. Screen 4 Spoken Number Parsing
// =========================================================================
test('Screen 4 parseSpokenAmount parses digits and vernacular number words accurately', () => {
  assert.equal(QAEngine.parseSpokenAmount('47000'), 47000);
  assert.equal(QAEngine.parseSpokenAmount('₹47,000'), 47000);
  assert.equal(QAEngine.parseSpokenAmount('47k'), 47000);
  assert.equal(QAEngine.parseSpokenAmount('forty seven thousand rupees'), 47000);
  assert.equal(QAEngine.parseSpokenAmount('നാല്പത്തിയേഴായിരം രൂപ'), 47000);
  assert.equal(QAEngine.parseSpokenAmount('सैंतालीस हजार रुपये'), 47000);
  assert.equal(QAEngine.parseSpokenAmount('நாற்பத்தேழாயிரம் ரூபாய்'), 47000);

  assert.equal(QAEngine.parseSpokenAmount('450'), 450);
  assert.equal(QAEngine.parseSpokenAmount('four hundred and fifty'), 450);
  assert.equal(QAEngine.parseSpokenAmount('നാനൂറ്റമ്പത് രൂപ'), 450);
  assert.equal(QAEngine.parseSpokenAmount('चार सौ पचास'), 450);
  assert.equal(QAEngine.parseSpokenAmount('நானூற்று ஐம்பது ரூபாய்'), 450);
});

// =========================================================================
// 5. Screen 5 Hard Consent/Hold Gate & Real SHA-256 Checksum
// =========================================================================
test('Screen 5 enforces HOLD_FOR_HUMAN_AGENT and computes verifiable SHA-256 checksum', async () => {
  assert.equal(appModule.computeDisbursalStatus(true, { q1: { passed: true, attempts: 1 }, q2: { passed: true, attempts: 1 } }), 'HOLD_FOR_HUMAN_AGENT');
  assert.equal(appModule.computeDisbursalStatus(false, { q1: { passed: false, attempts: 2 }, q2: { passed: true, attempts: 1 } }), 'HOLD_FOR_HUMAN_AGENT');
  assert.equal(appModule.computeDisbursalStatus(false, { q1: { passed: true, attempts: 1 }, q2: { passed: true, attempts: 1 } }), 'PROCEED_TO_ESIGN');

  const recHold = appModule.buildFinalRecord({
    sessionId: 'KFS-VNI-TEST-0001',
    consentTimestamp: '2026-12-10T10:00:00.000Z',
    replaysTriggered: 1,
    qaInteractions: [{ timestamp: '2026-12-10T10:01:00.000Z', query: 'waive interest', handler: 'OUT_OF_SCOPE_ESCALATION', matched_intent: 'out_of_scope_query', is_escalation: true }],
    scenarioState: {
      q1: { attempts: 1, passed: true, selectedAnswer: 'opt_b' },
      q2: { attempts: 2, passed: false, selectedAnswer: 'opt_a' }
    },
    humanAgentNeeded: true,
    escalationReasons: ['MISSED_Q2_TWICE']
  }, kfsData.LENDER_KFS_DATA);

  assert.equal(recHold.disbursal_status, 'HOLD_FOR_HUMAN_AGENT');
  assert.match(recHold.integrity_checksum, /^sha256-[a-f0-9]{64}$/);

  const asyncDigest = await kfsData.computeRecordChecksumAsync(recHold);
  assert.equal(asyncDigest, recHold.integrity_checksum);

  const nodeDigest = 'sha256-' + crypto.createHash('sha256').update(kfsData.canonicalRecordPayload(recHold)).digest('hex');
  assert.equal(nodeDigest, recHold.integrity_checksum);

  // Tamper check
  const tampered = { ...recHold, human_agent_needed: false };
  const tamperedDigest = await kfsData.computeRecordChecksumAsync(tampered);
  assert.notEqual(tamperedDigest, recHold.integrity_checksum);
});

// =========================================================================
// 6. Zero-Key Express Server (/api/health, /api/agent, /api/audit)
// =========================================================================
test('Express server boots with zero API keys, runs deterministic Q&A first, and persists audits', async () => {
  const savedKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kfs-vaani-test-'));
  const app = createApp({ dataDir: tmpDir });
  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // /api/health
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.mode, 'deterministic_only');

    // /api/agent deterministic first
    const detRes = await fetch(`${baseUrl}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'what if I miss 5 days', lang: 'en' })
    });
    assert.equal(detRes.status, 200);
    const detJson = await detRes.json();
    assert.equal(detJson.source, 'deterministic_js');
    assert.equal(detJson.ai_used, false);
    assert.equal(detJson.calculation.totalLateFee, 750);

    // /api/agent zero-key fallback for conversational question
    const fbRes = await fetch(`${baseUrl}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Can I pay on the 10th instead of the 5th?', lang: 'en' })
    });
    assert.equal(fbRes.status, 200);
    const fbJson = await fbRes.json();
    assert.equal(fbJson.source, 'deterministic_fallback');
    assert.equal(fbJson.ai_used, false);
    assert.equal(fbJson.is_escalation, true);

    // /api/audit persistence
    const sampleAudit = {
      session_id: 'KFS-VNI-API-TEST',
      loan_id: 'KFS-2026-9921',
      consent_timestamp: '2026-12-10T12:00:00.000Z',
      human_agent_needed: false,
      disbursal_status: 'PROCEED_TO_ESIGN'
    };
    const postAudit = await fetch(`${baseUrl}/api/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sampleAudit)
    });
    assert.equal(postAudit.status, 201);
    const saved = await postAudit.json();
    assert.equal(saved.saved, true);

    const getAudit = await fetch(`${baseUrl}/api/audit`);
    const list = await getAudit.json();
    assert.equal(list.count, 1);
    assert.equal(list.records[0].session_id, 'KFS-VNI-API-TEST');
  } finally {
    server.close();
    if (savedKey !== undefined) process.env.GEMINI_API_KEY = savedKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =========================================================================
// 7. RBI Compliance Rules, IRR Effective APR Solver, Cooling Payoff & GRO
// =========================================================================
test('RBI Compliance: IRR APR (~30.78%), mismatch warning, metadata, baselines, cooling payoff & GRO/hidden-fee FAQs', () => {
  kfsData.setActiveKFS(kfsData.LENDER_KFS_DATA);

  // Required KFS metadata & Regulatory Baselines
  assert.ok(kfsData.LENDER_KFS_DATA.unique_proposal_id);
  assert.equal(kfsData.LENDER_KFS_DATA.kfs_validity_working_days, 3);
  assert.ok(kfsData.LENDER_KFS_DATA.grievance_redressal_officer.name);
  assert.ok(kfsData.LENDER_KFS_DATA.grievance_redressal_officer.phone);
  assert.equal(kfsData.LENDER_KFS_DATA.direct_bank_disbursal_verified, true);
  assert.notEqual(
    kfsData.LENDER_KFS_DATA.data_integrity_hash,
    'sha256-e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  );
  assert.deepEqual(kfsData.RBI_REGULATORY_BASELINES, [
    'RBI KFS Circular Apr 15, 2024 (RBI/2024-25/18)',
    'RBI Digital Lending Master Directions Nov 28, 2025 (DOR.CRE.REC.266)',
    'RBI Microfinance Master Directions Nov 28, 2025 (DOR.MCS.REC.281)',
    'RBI Penal Charges Fair Lending Practice (RBI/2023-24/53)',
    'RBI Dark Patterns & Mis-selling Amendment Jun 15, 2026 (DOR.MCS.REC.102)',
    'RBI RAAI Guidance Dec 10, 2026 (RBI/2026-27/327)'
  ]);

  // Exact IRR Effective APR solver: 47000 / 4600 / 12 => ~30.78%
  const effApr = kfsData.calculateEffectiveAPR(47000, 4600, 12);
  assert.ok(Math.abs(effApr - 30.78) < 0.05, `Expected ~30.78%, got ${effApr}`);
  assert.ok(kfsData.calculateEffectiveAPR(24000, 550, 52, 'weekly') > 25);
  assert.ok(kfsData.calculateEffectiveAPR(24000, 1100, 26, 'fortnightly') > 25);

  // Mismatch warning flagged on Radhika Nair (18.5% printed vs 30.78% true IRR)
  const radhikaSummary = kfsData.calculateLoanSummary(kfsData.LENDER_KFS_DATA);
  assert.equal(radhikaSummary.effective_apr_percent, 30.78);
  assert.equal(radhikaSummary.apr_mismatch_warning, true);
  assert.match(radhikaSummary.apr_mismatch_message, /APR Mismatch Warning/i);
  assert.equal(radhikaSummary.broken_period_interest.first_cycle_days, 46);
  assert.equal(radhikaSummary.broken_period_interest.broken_period_days, 16);
  assert.equal(radhikaSummary.amortisation_summary.total_installments, 12);
  assert.equal(radhikaSummary.amortisation_summary.final_installment.closing_principal, 0);

  // Suresh Kumar printed APR matches true IRR (26.62% p.a.)
  const sureshSummary = kfsData.calculateLoanSummary(kfsData.SAMPLE_KFS_PROFILES[1]);
  assert.equal(sureshSummary.effective_apr_percent, 26.62);
  assert.equal(sureshSummary.apr_mismatch_warning, false);

  // Compliant KFS profile (Lakshmi Devi prints 23.93% matching IRR 23.93%) does NOT flag mismatch
  const lakshmiSummary = kfsData.calculateLoanSummary(kfsData.SAMPLE_KFS_PROFILES[2]);
  assert.equal(lakshmiSummary.effective_apr_percent, 23.93);
  assert.equal(lakshmiSummary.apr_mismatch_warning, false);

  // Audit Record derives borrower_id from KFS and includes regulatory baselines + RBI metadata
  const rec = appModule.buildFinalRecord({
    sessionId: 'KFS-VNI-RBI-CHECK',
    consentTimestamp: '2026-12-10T14:00:00.000Z',
    qaInteractions: [],
    scenarioState: { q1: { passed: true, attempts: 1 }, q2: { passed: true, attempts: 1 } },
    humanAgentNeeded: false
  }, kfsData.SAMPLE_KFS_PROFILES[1]);
  assert.equal(rec.borrower_id, 'BRW-4410');
  assert.deepEqual(rec.regulatory_baselines, kfsData.RBI_REGULATORY_BASELINES);
  assert.equal(rec.kfs_validity_working_days, 3);
  assert.equal(rec.direct_bank_disbursal_verified, true);

  // Late fee notes non-capitalization / non-compounding RBI rule
  const lateRbi = QAEngine.processQuery('what if I miss 5 days', 'en');
  assert.match(lateRbi.display_text, /cannot be capitalized or compounded/i);

  // "What if I miss one EMI?" must NOT parse "one" as 1 day
  assert.equal(QAEngine.extractDays('What if I miss one EMI?'), null);
  const missOneEmi = QAEngine.processQuery('What if I miss one EMI?', 'en');
  assert.equal(missOneEmi.needs_clarification, true);
  assert.equal(missOneEmi.matched_intent, 'late_fee_needs_days');

  // parseSpokenAmount("3 days times 150 is 450") returns 450 (not 3)
  assert.equal(QAEngine.parseSpokenAmount('3 days times 150 is 450'), 450);
  assert.equal(QAEngine.parseSpokenAmount('3 days times 150 is 450', 450), 450);

  // Parameterized foreclosure charge > 0 across all 4 languages (never claims ZERO)
  const kfsFee500 = { ...kfsData.LENDER_KFS_DATA, foreclosure_charge: 500 };
  for (const l of ['en', 'ml', 'hi', 'ta']) {
    const fcRes = QAEngine.processQuery('foreclosure charge', l, kfsFee500);
    assert.match(fcRes.display_text, /500/);
    assert.doesNotMatch(fcRes.display_text, /ZERO|പൂജ്യം|शून्य|பூஜ்ஜியம்/i);
  }

  // Cooling-off payoff: proportionate_retained uses nominal_interest_rate (18.5% -> ₹48 + ₹17 pro-rata fee = ₹47,065)
  // so processing fee is NOT double-counted; refunded_in_full / zero-fee falls back to effectiveApr (30.78% -> ₹79).
  const cool2 = QAEngine.processQuery('what if I cancel after 2 days?', 'en');
  assert.equal(cool2.handler, 'APPROVED_FAQ_LOOKUP');
  assert.equal(cool2.matched_intent, 'cooling_off_payoff_calculation');
  assert.equal(cool2.cooling_off_payoff.daysHeld, 2);
  assert.equal(cool2.cooling_off_payoff.penalty, 0);
  assert.equal(cool2.cooling_off_payoff.appliedRatePercent, 18.5);
  assert.equal(cool2.cooling_off_payoff.proportionateInterest, 48);
  assert.equal(cool2.cooling_off_payoff.retainedProcessingFee, 17);
  assert.equal(cool2.cooling_off_payoff.totalPayoff, 47065);
  assert.match(cool2.display_text, /proportionate interest/i);

  const cool2Refund = QAEngine.processQuery(
    'what if I cancel after 2 days?',
    'en',
    { ...kfsData.LENDER_KFS_DATA, processing_fee_retention_policy: 'refunded_in_full' }
  );
  assert.equal(cool2Refund.cooling_off_payoff.appliedRatePercent, 30.78);
  assert.equal(cool2Refund.cooling_off_payoff.proportionateInterest, 79);
  assert.equal(cool2Refund.cooling_off_payoff.retainedProcessingFee, 0);
  assert.equal(cool2Refund.cooling_off_payoff.totalPayoff, 47079);

  const zeroFeePayoff = kfsData.calculateCoolingOffPayoff(
    2,
    { ...kfsData.LENDER_KFS_DATA, processing_fee: 0, net_disbursed: 50000 }
  );
  assert.equal(zeroFeePayoff.retainedProcessingFee, 0);
  assert.equal(zeroFeePayoff.appliedRatePercent, zeroFeePayoff.effectiveAprPercent);

  // Anti-coercion toggle reset clears HOLD when coercion was the only flag, preserving other holds
  const coercedThenCleared = {
    sessionId: 'KFS-VNI-COERCION-RESET',
    consentTimestamp: '2026-12-12T00:00:00.000Z',
    qaInteractions: [],
    scenarioState: { q1: { passed: true, attempts: 1 }, q2: { passed: true, attempts: 1 } },
    coercionReported: true,
    coercionConfirmed: true,
    humanAgentNeeded: true,
    escalationReasons: ['COERCION_OR_BRIBE_REPORTED']
  };
  appModule.clearCoercionFlag(coercedThenCleared);
  assert.equal(coercedThenCleared.coercionReported, false);
  assert.deepEqual(coercedThenCleared.escalationReasons, []);
  assert.equal(coercedThenCleared.humanAgentNeeded, false);
  const cleanRec = appModule.buildFinalRecord(coercedThenCleared, kfsData.LENDER_KFS_DATA);
  assert.equal(cleanRec.anti_coercion_check.status, 'FREE_CONSENT_CONFIRMED');
  assert.equal(cleanRec.disbursal_status, 'PROCEED_TO_ESIGN');

  const mixedHoldState = {
    scenarioState: { q1: { passed: true, attempts: 1 }, q2: { passed: true, attempts: 1 } },
    coercionReported: true,
    coercionConfirmed: true,
    humanAgentNeeded: true,
    escalationReasons: ['OUT_OF_SCOPE_QUESTION', 'COERCION_OR_BRIBE_REPORTED']
  };
  appModule.clearCoercionFlag(mixedHoldState);
  assert.deepEqual(mixedHoldState.escalationReasons, ['OUT_OF_SCOPE_QUESTION']);
  assert.equal(mixedHoldState.humanAgentNeeded, true);

  // GRO FAQ handler
  const groRes = QAEngine.processQuery('Who is the Grievance Redressal Officer for complaints?', 'en');
  assert.equal(groRes.handler, 'APPROVED_FAQ_LOOKUP');
  assert.equal(groRes.matched_intent, 'gro_inquiry');
  assert.match(groRes.display_text, /Meera Menon/);
  assert.match(groRes.display_text, /1800-419-5521/);

  // Hidden fees FAQ handler
  const hiddenRes = QAEngine.processQuery('Are there any hidden fees or extra charges outside KFS?', 'en');
  assert.equal(hiddenRes.handler, 'APPROVED_FAQ_LOOKUP');
  assert.equal(hiddenRes.matched_intent, 'hidden_fees_inquiry');
  assert.match(hiddenRes.display_text, /no fee outside the Key Facts Statement can be charged/i);

  // parseTeachBackSummary normalizes BCP-47 tags like 'ml-IN' to localized feedback
  const mlInPartial = QAEngine.parseTeachBackSummary('47000', kfsData.LENDER_KFS_DATA, 'ml-IN');
  assert.equal(mlInPartial.matched_count, 1);
  assert.match(mlInPartial.feedback_text, /വിട്ടുപോയ വിവരങ്ങൾ ശ്രദ്ധിക്കുക/);
  assert.doesNotMatch(mlInPartial.feedback_text, /Please note the missed/i);
});

// =========================================================================
// 8. Universal Audio/Mic Pipeline: /api/tts, /api/transcribe & Numeric Guard
// =========================================================================
test('Server /api/tts validates inputs & serves LRU cache; /api/transcribe falls back cleanly; /api/agent rejects hallucinated numbers', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kfs-vaani-universal-'));
  let ttsUpstreamCalls = 0;

  // Test 8A: Zero-key mode + mocked TTS fetcher
  const appZeroKey = createApp({
    dataDir: tmpDir,
    isGeminiConfigured: () => false,
    isSarvamConfigured: () => false,
    ttsFetcher: async (lang, q) => {
      ttsUpstreamCalls++;
      return { buffer: Buffer.from(`MP3-${lang}-${q}`), contentType: 'audio/mpeg', provider: 'mock' };
    }
  });

  const srv1 = await new Promise(resolve => {
    const s = appZeroKey.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const base = `http://127.0.0.1:${srv1.address().port}`;

    // /api/tts validation errors
    const badLang = await fetch(`${base}/api/tts?lang=xx&q=hello`);
    assert.equal(badLang.status, 400);

    const missingQ = await fetch(`${base}/api/tts?lang=ml`);
    assert.equal(missingQ.status, 400);

    const tooLong = await fetch(`${base}/api/tts?lang=en&q=${'a'.repeat(221)}`);
    assert.equal(tooLong.status, 400);

    // /api/tts valid + LRU cache HIT on repeat
    const ttsMiss = await fetch(`${base}/api/tts?lang=ml&q=${encodeURIComponent('നമസ്കാരം')}`);
    assert.equal(ttsMiss.status, 200);
    assert.equal(ttsMiss.headers.get('x-tts-cache'), 'MISS');
    assert.match(ttsMiss.headers.get('content-type'), /audio\/mpeg/);
    assert.equal(ttsUpstreamCalls, 1);

    const ttsHit = await fetch(`${base}/api/tts?lang=ml&q=${encodeURIComponent('നമസ്കാരം')}`);
    assert.equal(ttsHit.status, 200);
    assert.equal(ttsHit.headers.get('x-tts-cache'), 'HIT');
    assert.equal(ttsHit.headers.get('accept-ranges'), 'bytes');
    assert.equal(ttsUpstreamCalls, 1); // Did not call upstream again!

    // /api/tts Range request support for mobile Safari / WebKit <audio>
    const expectedFull = Buffer.from(`MP3-ml-നമസ്കാരം`);
    const ttsRange = await fetch(`${base}/api/tts?lang=ml&q=${encodeURIComponent('നമസ്കാരം')}`, {
      headers: { Range: 'bytes=0-9' }
    });
    assert.equal(ttsRange.status, 206);
    assert.equal(ttsRange.headers.get('accept-ranges'), 'bytes');
    assert.equal(ttsRange.headers.get('content-range'), `bytes 0-9/${expectedFull.length}`);
    const rangeBuf = Buffer.from(await ttsRange.arrayBuffer());
    assert.equal(rangeBuf.length, 10);
    assert.equal(rangeBuf.toString('utf8'), expectedFull.subarray(0, 10).toString('utf8'));

    const badRange = await fetch(`${base}/api/tts?lang=ml&q=${encodeURIComponent('നമസ്കാരം')}`, {
      headers: { Range: 'bytes=9999-10005' }
    });
    assert.equal(badRange.status, 416);

    // /api/transcribe zero-key graceful fallback
    const trRes = await fetch(`${base}/api/transcribe?lang=ml`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/webm' },
      body: Buffer.from([1, 2, 3, 4])
    });
    assert.equal(trRes.status, 200);
    const trJson = await trRes.json();
    assert.equal(trJson.ok, false);
    assert.equal(trJson.mode, 'deterministic_only');
    assert.equal(trJson.fallback, 'text_input');
  } finally {
    srv1.close();
  }

  // Test 8B: Numeric Hallucination Guard on /api/agent
  const summary = kfsData.calculateLoanSummary(kfsData.LENDER_KFS_DATA);
  const directGuardReject = validateAgentNumbers(
    { headline: 'Special Deal', display_text: 'Your late fee is reduced to ₹999 at 9.5% interest.' },
    kfsData.LENDER_KFS_DATA,
    summary,
    { '3_days': '3 days × ₹150 = ₹450' }
  );
  assert.equal(directGuardReject.valid, false);
  assert.ok(directGuardReject.unverified.includes(999));
  assert.ok(directGuardReject.unverified.includes(9.5));

  // Verify validateAgentNumbers allows total_repayable (55200), total_interest (5200), total_credit_cost (8200)
  const totalGuardOk = validateAgentNumbers(
    {
      headline: 'Total Cost Summary',
      display_text: 'Total repayable is ₹55,200 with ₹5,200 interest and ₹8,200 total cost of credit.',
      spoken_text: 'Total repayable 55200 rupees, total interest 5200 rupees, total cost 8200 rupees.'
    },
    kfsData.LENDER_KFS_DATA,
    summary,
    {}
  );
  assert.equal(totalGuardOk.valid, true);

  let returnHallucination = true;
  const appMockAi = createApp({
    dataDir: tmpDir,
    isGeminiConfigured: () => true,
    isSarvamConfigured: () => false,
    agentCaller: async ({ query }) => {
      if (returnHallucination) {
        return {
          handler: 'HYBRID_AI_FACT_FENCED_AGENT',
          matched_intent: 'conversational_kfs_qa',
          is_escalation: false,
          raw_query: query,
          headline: 'Payment Date Info',
          display_text: 'You can pay on the 25th for a special ₹999 fee instead of ₹4,600.',
          spoken_text: 'Special 999 rupee fee.',
          badge: 'AI',
          icon: 'fa-robot',
          source: 'gemini_hybrid_ai',
          ai_used: true
        };
      }
      return {
        handler: 'HYBRID_AI_ESCALATION',
        matched_intent: 'out_of_policy_human_handoff',
        is_escalation: true,
        raw_query: query,
        headline: 'EMI Date Change Request',
        display_text: 'Your verified first EMI of ₹4,600 is due on 05-Jan-2027. A Human Loan Officer will call you about changing the due date.',
        spoken_text: 'Your EMI is four thousand six hundred rupees on 05 January 2027.',
        badge: 'AI',
        icon: 'fa-user-tie',
        source: 'gemini_hybrid_ai',
        ai_used: true
      };
    }
  });

  const srv2 = await new Promise(resolve => {
    const s = appMockAi.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const base2 = `http://127.0.0.1:${srv2.address().port}`;

    // Hallucinated numbers -> rejected and safely escalated
    const badAiRes = await fetch(`${base2}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Can I pay on the 10th instead of the 5th?', lang: 'en' })
    });
    assert.equal(badAiRes.status, 200);
    const badJson = await badAiRes.json();
    assert.equal(badJson.source, 'numeric_guard_fallback');
    assert.equal(badJson.ai_used, false);
    assert.equal(badJson.hallucination_guard_triggered, true);
    assert.equal(badJson.handler, 'OUT_OF_SCOPE_ESCALATION');
    assert.ok(badJson.rejected_numbers.includes(999));

    // Verified KFS numbers -> accepted
    returnHallucination = false;
    const goodAiRes = await fetch(`${base2}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Can I pay on the 10th instead of the 5th?', lang: 'en' })
    });
    assert.equal(goodAiRes.status, 200);
    const goodJson = await goodAiRes.json();
    assert.equal(goodJson.source, 'gemini_hybrid_ai');
    assert.equal(goodJson.ai_used, true);
    assert.equal(goodJson.hallucination_guard_triggered, false);
  } finally {
    srv2.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =========================================================================
// 9. FOIR Debt-Burden Alert, RBI Privacy/Recovery/CIBIL FAQs & QR Receipt
// =========================================================================
test('FOIR 50% Debt-Burden Alert, Privacy/Recovery/CIBIL FAQs, and QR Take-Home Receipt endpoints', async () => {
  kfsData.setActiveKFS(kfsData.LENDER_KFS_DATA);

  // Radhika Nair: 4600 / 15000 = 30.67% (within 50% limit)
  const radhikaFoir = kfsData.calculateFOIR(kfsData.LENDER_KFS_DATA);
  assert.equal(radhikaFoir.foir_percent, 30.67);
  assert.equal(radhikaFoir.exceeds_50_percent, false);

  // Override income to ₹8,000 => 4600 / 8000 = 57.5% (>50% Alert!)
  const alertFoir = kfsData.calculateFOIR(kfsData.LENDER_KFS_DATA, 8000, 0);
  assert.equal(alertFoir.foir_percent, 57.5);
  assert.equal(alertFoir.exceeds_50_percent, true);
  assert.match(alertFoir.alert_message, /50% FOIR Debt-Burden Alert/);

  // New deterministic RBI FAQs
  const privacy = QAEngine.processQuery('Will the loan app read my contacts or gallery photos privacy?', 'en');
  assert.equal(privacy.handler, 'APPROVED_FAQ_LOOKUP');
  assert.equal(privacy.matched_intent, 'rbi_privacy_inquiry');
  assert.match(privacy.display_text, /contacts, call logs/i);

  const recovery = QAEngine.processQuery('When can recovery agents call me without harassment?', 'en');
  assert.equal(recovery.handler, 'APPROVED_FAQ_LOOKUP');
  assert.equal(recovery.matched_intent, 'recovery_agent_inquiry');
  assert.match(recovery.display_text, /9:00 AM and 6:00 PM/i);
  assert.match(recovery.display_text, /DOR\.MCS\.REC\.281/);

  const cibil = QAEngine.processQuery('How does late EMI affect my CIBIL credit score?', 'en');
  assert.equal(cibil.handler, 'APPROVED_FAQ_LOOKUP');
  assert.equal(cibil.matched_intent, 'cibil_reporting_inquiry');
  assert.match(cibil.display_text, /CIBIL/i);

  const foirQ = QAEngine.processQuery('What is my FOIR debt burden?', 'en');
  assert.equal(foirQ.handler, 'APPROVED_FAQ_LOOKUP');
  assert.equal(foirQ.matched_intent, 'foir_debt_burden_inquiry');

  // QR Code SVG & Take-Home Receipt HTTP endpoints
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kfs-vaani-receipt-'));
  const app = createApp({ dataDir: tmpDir });
  const srv = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const base = `http://127.0.0.1:${srv.address().port}`;
    const sid = 'KFS-VNI-QR-TEST';

    // Missing receipt -> 404 HTML
    const missing = await fetch(`${base}/receipt/${sid}`);
    assert.equal(missing.status, 404);

    // Save audit record
    const rec = appModule.buildFinalRecord({
      sessionId: sid,
      consentTimestamp: '2026-12-12T00:00:00.000Z',
      qaInteractions: [],
      scenarioState: { q1: { passed: true, attempts: 1 }, q2: { passed: true, attempts: 1 } },
      humanAgentNeeded: false
    }, kfsData.LENDER_KFS_DATA);
    const saveRes = await fetch(`${base}/api/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rec)
    });
    assert.equal(saveRes.status, 201);
    const saveJson = await saveRes.json();
    assert.equal(saveJson.receipt_path, `/receipt/${sid}`);

    // QR SVG endpoint
    const qrRes = await fetch(`${base}/api/qr/${sid}`);
    assert.equal(qrRes.status, 200);
    assert.match(qrRes.headers.get('content-type'), /image\/svg\+xml/);
    const svg = await qrRes.text();
    assert.match(svg, /<svg[\s>]/);

    // Receipt HTML page
    const recRes = await fetch(`${base}/receipt/${sid}`);
    assert.equal(recRes.status, 200);
    assert.match(recRes.headers.get('content-type'), /text\/html/);
    const html = await recRes.text();
    assert.match(html, /KFS Vaani — Borrower Take-Home Receipt/);
    assert.match(html, /Radhika Nair/);
    assert.match(html, /47,000/);
    assert.match(html, /receipt-replay-btn/);

    // GET /api/audit masks PII by default
    const auditMaskedRes = await fetch(`${base}/api/audit`);
    assert.equal(auditMaskedRes.status, 200);
    const auditMaskedJson = await auditMaskedRes.json();
    assert.equal(auditMaskedJson.pii_masked, true);
    assert.equal(auditMaskedJson.records[0].borrower_name, '[BORROWER_REDACTED]');
    assert.equal(auditMaskedJson.records[0].borrower_id, '[BORROWER_ID_REDACTED]');

    // Malayalam receipt localizes spoken replayText into Malayalam
    const sidMl = 'KFS-VNI-ML-RECEIPT';
    const recMl = appModule.buildFinalRecord({
      sessionId: sidMl,
      selectedLang: 'ml',
      consentTimestamp: '2026-12-12T00:00:00.000Z',
      qaInteractions: [],
      scenarioState: { q1: { passed: true, attempts: 1 }, q2: { passed: true, attempts: 1 } },
      humanAgentNeeded: false
    }, kfsData.LENDER_KFS_DATA);
    await fetch(`${base}/api/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(recMl)
    });
    const recMlRes = await fetch(`${base}/receipt/${sidMl}`);
    const recMlHtml = await recMlRes.text();
    assert.match(recMlHtml, /കെ എഫ് എസ് വാണി രസീത്/);
  } finally {
    srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
