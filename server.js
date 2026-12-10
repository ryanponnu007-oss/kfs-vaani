/**
 * KFS Vaani - Express Server & 24x7 Fact-Fenced Conversational Agent Backend
 * - Serves static frontend assets cleanly on port 8080 with ZERO required API keys.
 * - Deterministic QAEngine runs FIRST on every query (0 LLM cost, 0 hallucination).
 * - Optional GEMINI_API_KEY unlocks fact-fenced 24x7 conversational handling for open-ended queries.
 * - Persists completed SHA-256 audit records locally to data/audit-records.json.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const {
  RBI_REGULATORY_BASELINES,
  LENDER_KFS_DATA,
  normalizeKFS,
  calculateLateFee,
  calculateLoanSummary
} = require('./kfs-data.js');
const QAEngine = require('./qa-engine.js');

// Lightweight zero-dependency .env loader (does not overwrite real env vars)
function loadOptionalDotEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.warn('Warning reading optional .env:', err.message);
  }
}

loadOptionalDotEnv();

function getGeminiApiKey() {
  return (process.env.GEMINI_API_KEY || '').trim();
}

function buildFactFencedSystemPrompt(kfs, summary, lateTable, langCode) {
  const langNames = {
    ml: 'Malayalam (മലയാളം) or Manglish if user writes in Manglish',
    hi: 'Hindi (हिन्दी) or Hinglish if user writes in Hinglish',
    ta: 'Tamil (தமிழ்) or Tanglish if user writes in Tanglish',
    en: 'Clear, simple Indian English'
  };

  return [
    'You are KFS Vaani, a warm, patient 24x7 RBI-compliant digital lending KFS assistant helping a small-town borrower understand their loan Key Facts Statement before e-Sign.',
    `Preferred active language: ${langNames[langCode] || langNames.en} (langCode=${langCode}).`,
    '',
    'STRICT FACT-FENCING RULES (NEVER VIOLATE):',
    '1. ONLY state financial figures, dates, bank details, and rules present in VERIFIED_KFS_JSON, DETERMINISTIC_SUMMARY, and DETERMINISTIC_LATE_FEE_TABLE below.',
    '2. NEVER invent, estimate, waive, reduce, or alter any rupee amount, interest rate, due date, fee, or lender policy.',
    '3. If the borrower asks for something out-of-policy (such as waiving interest, reducing APR, changing due date permanently, extending tenure, or requesting an exception), politely state what the verified KFS specifies, set "is_escalation": true, and reassure them that a Human Loan Officer will call them without blocking their progress.',
    '4. In "spoken_text", write numbers in natural spoken words for Malayalam or Tamil (e.g., അൻപതിനായിരം രൂപ / നാനൂറ്റമ്പത് രൂപ / ஐம்பதாயிரம் ரூபாய்) so TTS pronounces them cleanly. Keep "display_text" concise with clear rupee digits.',
    '5. Respond strictly as valid JSON with keys: "headline" (string), "display_text" (string), "spoken_text" (string), "is_escalation" (boolean).',
    '',
    'VERIFIED_KFS_JSON:',
    JSON.stringify(kfs, null, 2),
    '',
    'DETERMINISTIC_SUMMARY:',
    JSON.stringify(summary, null, 2),
    '',
    'DETERMINISTIC_LATE_FEE_TABLE (days 1..10):',
    JSON.stringify(lateTable, null, 2),
    '',
    'RBI_REGULATORY_BASELINES:',
    JSON.stringify(kfs.regulatory_baselines || RBI_REGULATORY_BASELINES)
  ].join('\n');
}

async function callGeminiAgent({ query, lang, history, kfs }) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;

  const summary = calculateLoanSummary(kfs);
  const lateTable = {};
  for (let d = 1; d <= 10; d++) {
    lateTable[`${d}_days`] = calculateLateFee(d, kfs).formula;
  }

  const systemPrompt = buildFactFencedSystemPrompt(kfs, summary, lateTable, lang);
  const recentHistory = Array.isArray(history) ? history.slice(-6) : [];
  const historyBlock = recentHistory.map(turn => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(turn.text || '').slice(0, 600) }]
  }));

  const contents = [
    ...historyBlock,
    { role: 'user', parts: [{ text: String(query || '').slice(0, 800) }] }
  ];

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 450,
          responseMimeType: 'application/json'
        }
      })
    });

    if (!response.ok) {
      throw new Error(`Gemini HTTP ${response.status}`);
    }

    const data = await response.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    const parsed = JSON.parse(cleaned);

    if (!parsed || typeof parsed.display_text !== 'string' || !parsed.display_text.trim()) {
      throw new Error('Invalid JSON structure from Gemini');
    }

    return {
      handler: parsed.is_escalation ? 'HYBRID_AI_ESCALATION' : 'HYBRID_AI_FACT_FENCED_AGENT',
      matched_intent: parsed.is_escalation ? 'out_of_policy_human_handoff' : 'conversational_kfs_qa',
      is_escalation: Boolean(parsed.is_escalation),
      raw_query: query,
      headline: String(parsed.headline || 'KFS Assistant').slice(0, 140),
      display_text: String(parsed.display_text).trim(),
      spoken_text: String(parsed.spoken_text || parsed.display_text).trim(),
      badge: parsed.is_escalation
        ? '24×7 AI Guardrail -> Human Loan Officer'
        : '24×7 Fact-Fenced AI (KFS Verified)',
      icon: parsed.is_escalation ? 'fa-user-tie' : 'fa-robot',
      source: 'gemini_hybrid_ai',
      ai_used: true
    };
  } finally {
    clearTimeout(timer);
  }
}

function createApp(options = {}) {
  const app = express();
  const dataDir = options.dataDir || path.join(__dirname, 'data');
  const auditFile = path.join(dataDir, 'audit-records.json');

  app.use(express.json({ limit: '1mb' }));

  // Serve static web app files cleanly (do not expose server.js, tests/, or data/ directly)
  const publicFiles = new Set([
    '/index.html',
    '/styles.css',
    '/kfs-data.js',
    '/translations.js',
    '/qa-engine.js',
    '/audio-engine.js',
    '/speech-recognition.js',
    '/app.js'
  ]);

  app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
  });

  app.get(/^\/[^/]+$/, (req, res, next) => {
    if (publicFiles.has(req.path)) {
      return res.sendFile(path.join(__dirname, req.path.slice(1)));
    }
    return next();
  });

  // Health endpoint for frontend mode detection & Docker verification
  app.get('/api/health', (req, res) => {
    const hasKey = Boolean(getGeminiApiKey());
    res.json({
      ok: true,
      service: 'kfs-vaani',
      mode: hasKey ? 'hybrid_ai' : 'deterministic_only',
      gemini_configured: hasKey,
      timestamp: new Date().toISOString()
    });
  });

  // 24x7 Fact-Fenced Conversational Agent endpoint
  app.post('/api/agent', async (req, res) => {
    const body = req.body || {};
    const query = String(body.query || '').trim();
    const lang = ['ml', 'en', 'hi', 'ta'].includes(body.lang) ? body.lang : 'en';
    const history = Array.isArray(body.history) ? body.history.slice(-6) : [];

    let activeKfs = LENDER_KFS_DATA;
    if (body.kfs && typeof body.kfs === 'object') {
      try {
        activeKfs = normalizeKFS(body.kfs);
      } catch (err) {
        activeKfs = LENDER_KFS_DATA;
      }
    }

    if (!query) {
      return res.status(400).json({ error: 'Missing query' });
    }

    // Step 1: Always run deterministic QAEngine FIRST (0 LLM cost, 0 hallucination)
    const deterministicResult = QAEngine.processQuery(query, lang, activeKfs);
    if (deterministicResult.handler !== 'OUT_OF_SCOPE_ESCALATION') {
      return res.json({
        ...deterministicResult,
        source: 'deterministic_js',
        ai_used: false
      });
    }

    // Step 2: Optional Gemini AI for open-ended / conversational queries if GEMINI_API_KEY is set
    if (getGeminiApiKey()) {
      try {
        const aiResult = await callGeminiAgent({ query, lang, history, kfs: activeKfs });
        if (aiResult) {
          return res.json(aiResult);
        }
      } catch (err) {
        console.warn('Gemini fallback triggered -> returning deterministic escalation:', err.message);
      }
    }

    // Step 3: Clean deterministic fallback when no API key is configured or API fails
    return res.json({
      ...deterministicResult,
      source: 'deterministic_fallback',
      ai_used: false
    });
  });

  // Persist completed acknowledgement audit records locally
  app.post('/api/audit', (req, res) => {
    const record = req.body;
    if (!record || typeof record !== 'object' || !record.session_id) {
      return res.status(400).json({ saved: false, error: 'Invalid audit record payload' });
    }

    try {
      fs.mkdirSync(dataDir, { recursive: true });
      let existing = [];
      if (fs.existsSync(auditFile)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(auditFile, 'utf8'));
          if (Array.isArray(parsed)) existing = parsed;
        } catch (_) {
          existing = [];
        }
      }

      const serverHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({
          session_id: record.session_id,
          loan_id: record.loan_id,
          consent_timestamp: record.consent_timestamp,
          human_agent_needed: Boolean(record.human_agent_needed)
        }))
        .digest('hex');

      const storedEntry = {
        ...record,
        server_received_at: new Date().toISOString(),
        server_receipt_sha256: `sha256-${serverHash}`
      };

      const idx = existing.findIndex(r => r.session_id === record.session_id);
      if (idx >= 0) {
        existing[idx] = storedEntry;
      } else {
        existing.unshift(storedEntry);
      }
      if (existing.length > 100) existing = existing.slice(0, 100);

      fs.writeFileSync(auditFile, JSON.stringify(existing, null, 2), 'utf8');
      return res.status(201).json({
        saved: true,
        session_id: record.session_id,
        total_records: existing.length,
        server_receipt_sha256: storedEntry.server_receipt_sha256
      });
    } catch (err) {
      return res.status(500).json({ saved: false, error: err.message });
    }
  });

  app.get('/api/audit', (req, res) => {
    try {
      if (!fs.existsSync(auditFile)) {
        return res.json({ count: 0, records: [] });
      }
      const parsed = JSON.parse(fs.readFileSync(auditFile, 'utf8'));
      const records = Array.isArray(parsed) ? parsed : [];
      return res.json({ count: records.length, records });
    } catch (err) {
      return res.status(500).json({ count: 0, records: [], error: err.message });
    }
  });

  return app;
}

if (require.main === module) {
  const PORT = parseInt(process.env.PORT, 10) || 8080;
  const app = createApp();
  app.listen(PORT, '0.0.0.0', () => {
    const mode = getGeminiApiKey() ? 'hybrid_ai' : 'deterministic_only';
    console.log(`KFS Vaani server running on http://localhost:${PORT} [mode: ${mode}]`);
  });
}

module.exports = {
  createApp,
  buildFactFencedSystemPrompt
};
