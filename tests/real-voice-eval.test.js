'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const kfsData = require('../kfs-data.js');
const QAEngine = require('../qa-engine.js');
const appModule = require('../app.js');
const { createApp, redactPiiForExternalLlm } = require('../server.js');

// =========================================================================
// 1. Open-Ended 1-Sentence Spoken Teach-Back (ml, hi, ta, en, Manglish/Hinglish)
// =========================================================================
test('parseTeachBackSummary evaluates 3 core facts accurately with zero false passes', () => {
  const kfs = kfsData.LENDER_KFS_DATA;

  // English natural messy sentence (all 3 present)
  const enFull = QAEngine.parseTeachBackSummary(
    'Okay sir after fee I will get 47,000 in my bank, pay 4,600 monthly EMI, and 150 per day if late.',
    kfs,
    'en'
  );
  assert.equal(enFull.all_passed, true);
  assert.equal(enFull.matched_count, 3);
  assert.deepEqual(enFull.missed_facts, []);

  // English spoken words (all 3 present)
  const enWords = QAEngine.parseTeachBackSummary(
    'Forty seven thousand cash in bank, four thousand six hundred monthly, one hundred fifty penalty',
    kfs,
    'en'
  );
  assert.equal(enWords.all_passed, true);
  assert.equal(enWords.matched_count, 3);

  // Malayalam sentence (all 3 present)
  const mlFull = QAEngine.parseTeachBackSummary(
    'നാൽപ്പത്തിയേഴായിരം രൂപ കയ്യിൽ കിട്ടും, നാലായിരത്തി അറുന്നൂറ് രൂപ മാസതവണ, വൈകിയാൽ നൂറ്റമ്പത് രൂപ പിഴ.',
    kfs,
    'ml'
  );
  assert.equal(mlFull.all_passed, true);
  assert.equal(mlFull.matched_count, 3);

  // Hindi sentence (all 3 present)
  const hiFull = QAEngine.parseTeachBackSummary(
    'मेरे खाते में सैंतालीस हजार आएंगे, हर महीने चार हजार छह सौ किस्त और लेट होने पर एक सौ पचास रुपये दिन का चार्ज।',
    kfs,
    'hi'
  );
  assert.equal(hiFull.all_passed, true);
  assert.equal(hiFull.matched_count, 3);

  // Tamil sentence (all 3 present)
  const taFull = QAEngine.parseTeachBackSummary(
    'என் வங்கியில் நாற்பத்தேழாயிரம் வரும், மாதம் நான்காயிரத்து அறுநூறு தவணை, தாமதமானால் நூற்று ஐம்பது அபராதம்.',
    kfs,
    'ta'
  );
  assert.equal(taFull.all_passed, true);
  assert.equal(taFull.matched_count, 3);

  // Hinglish / Manglish with partial miss (47k cash & 4.6k emi right, missed 150 late fee -> mentions only late fee!)
  const partial = QAEngine.parseTeachBackSummary(
    'bhaiya 47k bank me aayega aur 4.6k emi har mahine dena hai, baki late ka 500 bola tha shayad',
    kfs,
    'en'
  );
  assert.equal(partial.all_passed, false);
  assert.equal(partial.checks.net_disbursed.passed, true);
  assert.equal(partial.checks.monthly_emi.passed, true);
  assert.equal(partial.checks.late_fee_per_day.passed, false);
  assert.deepEqual(partial.missed_facts, ['late_fee_per_day']);
  assert.match(partial.feedback_text, /150/);
  assert.doesNotMatch(partial.feedback_text, /47,000/); // Re-explains ONLY missed fact

  // Strict zero-false-pass test: wrong amounts must NEVER pass!
  const allWrong = QAEngine.parseTeachBackSummary(
    'I will get 50,000 in my bank, pay 4,000 EMI every month, and 450 per day penalty',
    kfs,
    'ml'
  );
  assert.equal(allWrong.all_passed, false);
  assert.equal(allWrong.matched_count, 0);
  assert.deepEqual(allWrong.missed_facts, ['net_disbursed', 'monthly_emi', 'late_fee_per_day']);

  // Malayalam 450 phrase "നാനൂറ്റമ്പത്" must NOT falsely match 150 "നൂറ്റമ്പത്"!
  const ml450Only = QAEngine.parseTeachBackSummary('നാനൂറ്റമ്പത് രൂപ പിഴ', kfs, 'ml');
  assert.equal(ml450Only.checks.late_fee_per_day.passed, false);
  assert.equal(QAEngine.parseSpokenAmount('നാനൂറ്റമ്പത് രൂപ'), 450);

  // Anti-coercion report enforces HOLD_FOR_HUMAN_AGENT
  const recCoerced = appModule.buildFinalRecord({
    sessionId: 'KFS-VNI-COERCION-01',
    consentTimestamp: '2026-12-12T00:00:00.000Z',
    qaInteractions: [],
    scenarioState: { q1: { passed: true, attempts: 1 }, q2: { passed: true, attempts: 1 } },
    humanAgentNeeded: true,
    coercionReported: true,
    escalationReasons: ['COERCION_OR_BRIBE_REPORTED']
  }, kfs);
  assert.equal(recCoerced.disbursal_status, 'HOLD_FOR_HUMAN_AGENT');
  assert.equal(recCoerced.agent_flagged, true);
  assert.equal(recCoerced.anti_coercion_check.status, 'HOLD_GRO_ALERT');
});

// =========================================================================
// 2. 12-Point RBI Compliance Firewall
// =========================================================================
test('evaluateRbiComplianceFirewall validates 12 deterministic RBI & DPDP checks', () => {
  const radhikaFw = kfsData.evaluateRbiComplianceFirewall(kfsData.LENDER_KFS_DATA);
  assert.equal(radhikaFw.total_checks, 12);
  assert.equal(radhikaFw.checks.length, 12);
  // Radhika has 18.5% printed vs 30.78% true IRR (>5% gap) => catches FAIL on IRR check while other checks pass
  const irrChk = radhikaFw.checks.find(c => c.id === 'irr_apr_mismatch');
  assert.equal(irrChk.status, 'FAIL');
  assert.equal(radhikaFw.fail_count, 1);

  // Lakshmi Devi matches printed APR (23.93%) & FOIR < 50% => all 12 PASS
  const lakshmiFw = kfsData.evaluateRbiComplianceFirewall(kfsData.SAMPLE_KFS_PROFILES[2]);
  assert.equal(lakshmiFw.overall_status, 'PASS');
  assert.equal(lakshmiFw.pass_count, 12);

  // Non-compliant KFS payload checks: capitalized penal charges, missing cooling-off, FOIR > 60%, >₹3L income
  const badKfs = {
    ...kfsData.SAMPLE_KFS_PROFILES[2],
    cooling_off_days: 0,
    penal_charges_capitalized: true,
    declared_monthly_income: 30000, // ₹3.6L/yr (>₹3L MFI cap warning)
    existing_monthly_emis: 14000,   // (6400+14000)/30000 = 68% FOIR (>60% fail)
    dpdp_consent_revocable: false
  };
  const badFw = kfsData.evaluateRbiComplianceFirewall(badKfs);
  assert.equal(badFw.overall_status, 'FAIL');
  assert.equal(badFw.checks.find(c => c.id === 'cooling_off_window').status, 'FAIL');
  assert.equal(badFw.checks.find(c => c.id === 'penal_non_capitalized').status, 'FAIL');
  assert.equal(badFw.checks.find(c => c.id === 'foir_50_cap').status, 'FAIL');
  assert.equal(badFw.checks.find(c => c.id === 'mfi_3l_household_income').status, 'WARNING');
  assert.equal(badFw.checks.find(c => c.id === 'recovery_hours_dpdp_consent').status, 'FAIL');

  // normalizeKFS MUST NOT auto-default omitted compliance booleans to true
  const minimalKfs = kfsData.normalizeKFS({ loan_amount: 50000, monthly_emi: 4600, tenure_months: 12 });
  assert.equal(minimalKfs.direct_bank_disbursal_verified, null);
  assert.equal(minimalKfs.cims_dla_verified, null);
  assert.equal(minimalKfs.dpdp_consent_revocable, null);
  const minimalFw = kfsData.evaluateRbiComplianceFirewall(minimalKfs);
  assert.equal(minimalFw.checks.find(c => c.id === 'direct_bank_and_cims_dla').status, 'FAIL');
  assert.equal(minimalFw.checks.find(c => c.id === 'recovery_hours_dpdp_consent').status, 'FAIL');
});

// =========================================================================
// 3. DPDP PII Redaction, /api/parse-kfs, Pitch Deck & TwiML Webhooks
// =========================================================================
test('DPDP PII redaction, /api/parse-kfs scan/fallback, TwiML webhooks, and pitch deck serve cleanly', async () => {
  const redacted = redactPiiForExternalLlm(kfsData.LENDER_KFS_DATA);
  assert.equal(redacted.borrower_name, '[BORROWER]');
  assert.equal(redacted.borrower_phone, '[MASKED_PHONE]');
  assert.equal(redacted.disbursal_bank_account, '[MASKED_ACCOUNT]');
  assert.equal(redacted.loan_amount, 50000);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kfs-vaani-eval-'));
  let observedGeminiKfs = null;

  // Server A: Zero-key mode
  const appZero = createApp({
    dataDir: tmpDir,
    isGeminiConfigured: () => false,
    isSarvamConfigured: () => false
  });
  const srvZero = await new Promise(resolve => {
    const s = appZero.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const baseZero = `http://127.0.0.1:${srvZero.address().port}`;

    // /api/agent deterministic returns pii_redacted: true
    const agentDet = await fetch(`${baseZero}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '5 days delay', lang: 'en' })
    });
    const agentDetJson = await agentDet.json();
    assert.equal(agentDetJson.pii_redacted, true);

    // /api/parse-kfs zero-key clean fallback with multipart FormData upload
    const fd = new FormData();
    fd.append('kfs_file', new Blob([Buffer.from('fake-jpg-bytes')], { type: 'image/jpeg' }), 'sample-kfs.jpg');
    const parseZero = await fetch(`${baseZero}/api/parse-kfs`, { method: 'POST', body: fd });
    assert.equal(parseZero.status, 200);
    const parseZeroJson = await parseZero.json();
    assert.equal(parseZeroJson.ok, false);
    assert.equal(parseZeroJson.mode, 'deterministic_only');
    assert.equal(parseZeroJson.pii_redacted, true);

    // Reject unsupported file extension / MIME
    const fdBad = new FormData();
    fdBad.append('kfs_file', new Blob([Buffer.from('evil')], { type: 'application/x-msdownload' }), 'bad.exe');
    const parseBad = await fetch(`${baseZero}/api/parse-kfs`, { method: 'POST', body: fdBad });
    assert.equal(parseBad.status, 400);

    // TwiML /api/voice-call/start & /api/voice-call/turn
    const twimlStart = await fetch(`${baseZero}/api/voice-call/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'Digits=4'
    });
    assert.equal(twimlStart.status, 200);
    assert.match(twimlStart.headers.get('content-type'), /application\/xml/);
    const twimlStartXml = await twimlStart.text();
    assert.match(twimlStartXml, /<Response>/);
    assert.match(twimlStartXml, /<Gather/);
    assert.match(twimlStartXml, /50000 rupees/);

    const twimlTurn = await fetch(`${baseZero}/api/voice-call/turn?lang=en`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'SpeechResult=what+if+I+miss+5+days'
    });
    assert.equal(twimlTurn.status, 200);
    assert.match(twimlTurn.headers.get('content-type'), /application\/xml/);
    const twimlTurnXml = await twimlTurn.text();
    assert.match(twimlTurnXml, /750 rupees/);

    // Pitch deck static route
    const deckRes = await fetch(`${baseZero}/docs/pitch-deck.html`);
    assert.equal(deckRes.status, 200);
    assert.match(await deckRes.text(), /Embedded B2B SaaS/);
  } finally {
    srvZero.close();
  }

  // Server B: Hybrid AI mocks confirming PII redaction BEFORE Gemini call & /api/parse-kfs pipeline
  const appMock = createApp({
    dataDir: tmpDir,
    isGeminiConfigured: () => true,
    isSarvamConfigured: () => false,
    agentCaller: async ({ query, kfs }) => {
      observedGeminiKfs = kfs;
      return {
        handler: 'HYBRID_AI_ESCALATION',
        matched_intent: 'out_of_policy_human_handoff',
        is_escalation: true,
        raw_query: query,
        headline: 'Verified EMI Info',
        display_text: 'Your EMI is ₹4,600.',
        spoken_text: 'Your EMI is four thousand six hundred rupees.',
        badge: 'AI',
        icon: 'fa-user-tie',
        source: 'gemini_hybrid_ai',
        ai_used: true
      };
    },
    kfsParser: async () => ({
      loan_id: 'KFS-SCAN-01',
      unique_proposal_id: 'PROP-SCAN-01',
      borrower_name: 'LEAKED NAME SHOULD BE STRIPPED',
      borrower_phone: '+91 99999 88888',
      disbursal_bank_account: 'HDFC 123456789012',
      loan_amount: 60000,
      processing_fee: 2000,
      net_disbursed: 58000,
      monthly_emi: 5500,
      tenure_months: 12,
      late_fee_per_day: 200,
      cooling_off_days: 3,
      foreclosure_charge: 0,
      annual_percentage_rate: '18.0% p.a.',
      declared_monthly_income: 20000
    })
  });
  const srvMock = await new Promise(resolve => {
    const s = appMock.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const baseMock = `http://127.0.0.1:${srvMock.address().port}`;

    // Verify Gemini mock received redacted KFS ONLY AND masked account digits in spoken_text get rejected
    const aiRes = await fetch(`${baseMock}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Can I pay on the 10th instead of the 5th?', lang: 'en' })
    });
    const aiJson = await aiRes.json();
    assert.equal(aiJson.pii_redacted, true);
    assert.equal(observedGeminiKfs.borrower_name, '[BORROWER]');
    assert.equal(observedGeminiKfs.borrower_phone, '[MASKED_PHONE]');
    assert.equal(observedGeminiKfs.disbursal_bank_account, '[MASKED_ACCOUNT]');

    const { validateAgentNumbers } = require('../server.js');
    const redactedRadhika = redactPiiForExternalLlm(kfsData.LENDER_KFS_DATA);
    const maskedDigitsCheck = validateAgentNumbers(
      { headline: 'Account check', display_text: 'Confirmed', spoken_text: 'Sending to account 4921' },
      redactedRadhika,
      kfsData.calculateLoanSummary(kfsData.LENDER_KFS_DATA),
      {}
    );
    assert.equal(maskedDigitsCheck.valid, false);
    assert.ok(maskedDigitsCheck.unverified.includes(4921));

    // Verify /api/parse-kfs normalizes, redacts leaked PII, & evaluates 12-point firewall
    const fd2 = new FormData();
    fd2.append('kfs_file', new Blob([Buffer.from('%PDF-1.4')], { type: 'application/pdf' }), 'scanned-kfs.pdf');
    const parseRes = await fetch(`${baseMock}/api/parse-kfs`, { method: 'POST', body: fd2 });
    assert.equal(parseRes.status, 200);
    const parseJson = await parseRes.json();
    assert.equal(parseJson.ok, true);
    assert.equal(parseJson.pii_redacted, true);
    assert.equal(parseJson.kfs.borrower_name, '[BORROWER]');
    assert.equal(parseJson.kfs.borrower_phone, '[MASKED_PHONE]');
    assert.equal(parseJson.kfs.disbursal_bank_account, '[MASKED_ACCOUNT]');
    assert.equal(parseJson.kfs.loan_amount, 60000);
    assert.equal(parseJson.firewall.total_checks, 12);
    assert.ok(parseJson.summary.effective_apr_percent > 18);
  } finally {
    srvMock.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
