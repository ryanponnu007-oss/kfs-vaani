/**
 * KFS Vaani - Express Server & Universal Voice/Agent Pipeline
 * - Serves static frontend assets cleanly on port 8080 with ZERO required API keys.
 * - GET /api/tts: Same-origin TTS proxy (optional Sarvam Bulbul -> Google TTS) with in-memory LRU cache.
 * - POST /api/transcribe: Universal audio fallback (optional Sarvam/Gemini -> deterministic_only signal).
 * - POST /api/agent: Deterministic QAEngine FIRST + optional fact-fenced Gemini + Numeric Hallucination Guard.
 * - POST /api/audit & GET /api/audit: Persists completed SHA-256 audit records to data/audit-records.json.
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

function getSarvamApiKey() {
  return (process.env.SARVAM_API_KEY || '').trim();
}

const BCP47_MAP = {
  ml: 'ml-IN',
  ta: 'ta-IN',
  hi: 'hi-IN',
  en: 'en-IN'
};

// Simple bounded in-memory LRU cache for TTS audio buffers
class TtsLruCache {
  constructor(maxEntries = 200) {
    this.maxEntries = maxEntries;
    this.map = new Map();
  }
  get(key) {
    if (!this.map.has(key)) return null;
    const val = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }
  set(key, val) {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      this.map.delete(oldestKey);
    }
    this.map.set(key, val);
  }
}

function extractNumericTokens(text) {
  const matches = String(text || '').match(/\d[\d,]*(?:\.\d+)?/g) || [];
  return matches
    .map(tok => Number(tok.replace(/,/g, '')))
    .filter(n => Number.isFinite(n));
}

/**
 * Collect all verified numbers present in VERIFIED_KFS_JSON, DETERMINISTIC_SUMMARY, and DETERMINISTIC_LATE_FEE_TABLE.
 */
function buildAllowedNumbersSet(kfs, summary, lateTable) {
  const allowed = new Set([0]);
  const sources = [
    JSON.stringify(kfs || {}),
    JSON.stringify(summary || {}),
    JSON.stringify(lateTable || {})
  ];
  for (const src of sources) {
    for (const num of extractNumericTokens(src)) {
      allowed.add(num);
    }
  }
  return allowed;
}

/**
 * Validate every number in AI display_text & headline against verified deterministic numbers.
 * Rejects any reply containing unverified rupee figures, percentages, or day counts.
 */
function validateAgentNumbers(aiResult, kfs, summary, lateTable) {
  const allowed = buildAllowedNumbersSet(kfs, summary, lateTable);
  const textToCheck = `${aiResult.headline || ''} ${aiResult.display_text || ''}`;
  const foundNumbers = extractNumericTokens(textToCheck);
  const unverified = foundNumbers.filter(n => !allowed.has(n));
  return {
    valid: unverified.length === 0,
    foundNumbers,
    unverified
  };
}

function buildFactFencedSystemPrompt(kfs, summary, lateTable, langCode) {
  const langNames = {
    ml: 'Malayalam (മലയാളം) or Manglish if user writes in Manglish',
    hi: 'Hindi (हिन्दी) or Hinglish if user writes in Hinglish',
    ta: 'Tamil (தமிழ்) or Tanglish if user writes in Tanglish',
    en: 'Clear, simple Indian English'
  };

  return [
    'You are KFS Vaani, a warm, patient RBI-compliant digital lending KFS assistant helping a small-town borrower understand their loan Key Facts Statement before e-Sign.',
    `Preferred active language: ${langNames[langCode] || langNames.en} (langCode=${langCode}).`,
    '',
    'STRICT FACT-FENCING RULES (NEVER VIOLATE):',
    '1. ONLY state financial figures, dates, percentages, day counts, bank details, and rules present in VERIFIED_KFS_JSON, DETERMINISTIC_SUMMARY, and DETERMINISTIC_LATE_FEE_TABLE below.',
    '2. NEVER invent, estimate, waive, reduce, or alter any rupee amount, interest rate, due date, fee, or lender policy. Any unverified digit in headline or display_text will be rejected.',
    '3. If the borrower asks for something out-of-policy (such as waiving interest, reducing APR, changing due date permanently, extending tenure, or requesting an exception), politely state what the verified KFS specifies, set "is_escalation": true, and reassure them that a Human Loan Officer will call them without blocking their progress.',
    '4. In "spoken_text", write numbers in natural spoken words for Malayalam or Tamil (e.g., അൻപതിനായിരം രൂപ / നാനൂറ്റമ്പത് രൂപ / ஐம்பதாயிரம் ரூபாய்) so TTS pronounces them cleanly. Keep "display_text" concise with clear rupee digits from the verified tables.',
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

function buildDeterministicLateTable(kfs) {
  const lateTable = {};
  for (let d = 1; d <= 10; d++) {
    lateTable[`${d}_days`] = calculateLateFee(d, kfs).formula;
  }
  return lateTable;
}

async function callGeminiAgent({ query, lang, history, kfs }) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;

  const summary = calculateLoanSummary(kfs);
  const lateTable = buildDeterministicLateTable(kfs);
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

async function fetchTtsAudio(lang, text) {
  const sarvamKey = getSarvamApiKey();
  if (sarvamKey) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const sarvamRes = await fetch('https://api.sarvam.ai/text-to-speech', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-subscription-key': sarvamKey
          },
          signal: controller.signal,
          body: JSON.stringify({
            inputs: [text],
            target_language_code: BCP47_MAP[lang] || 'ml-IN',
            speaker: 'meera',
            model: 'bulbul:v1'
          })
        });
        if (sarvamRes.ok) {
          const payload = await sarvamRes.json();
          const b64 = Array.isArray(payload.audios) ? payload.audios[0] : null;
          if (b64) {
            return {
              buffer: Buffer.from(b64, 'base64'),
              contentType: 'audio/wav',
              provider: 'sarvam'
            };
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      console.warn('Sarvam TTS failed, falling back to Google TTS:', err.message);
    }
  }

  const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${encodeURIComponent(lang)}&client=tw-ob&q=${encodeURIComponent(text)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const upstream = await fetch(ttsUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://translate.google.com/'
      }
    });
    if (!upstream.ok) {
      throw new Error(`Upstream TTS HTTP ${upstream.status}`);
    }
    const arrBuf = await upstream.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    if (!buf.length) {
      throw new Error('Upstream TTS returned empty audio');
    }
    return {
      buffer: buf,
      contentType: upstream.headers.get('content-type') || 'audio/mpeg',
      provider: 'google_tts'
    };
  } finally {
    clearTimeout(timer);
  }
}

async function transcribeAudioServer(audioBuffer, mimeType, lang) {
  const sarvamKey = getSarvamApiKey();
  const geminiKey = getGeminiApiKey();

  if (sarvamKey) {
    const form = new FormData();
    const ext = mimeType.includes('mp4') ? 'm4a' : (mimeType.includes('ogg') ? 'ogg' : 'webm');
    form.append('file', new Blob([audioBuffer], { type: mimeType || 'audio/webm' }), `speech.${ext}`);
    form.append('model', 'saarika:v2');
    form.append('language_code', BCP47_MAP[lang] || 'unknown');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch('https://api.sarvam.ai/speech-to-text', {
        method: 'POST',
        headers: { 'api-subscription-key': sarvamKey },
        signal: controller.signal,
        body: form
      });
      if (res.ok) {
        const data = await res.json();
        const transcript = String(data.transcript || '').trim();
        if (transcript) {
          return { ok: true, transcript, provider: 'sarvam' };
        }
      }
    } finally {
      clearTimeout(timer);
    }
  }

  if (geminiKey) {
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
    const base64Audio = audioBuffer.toString('base64');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [
              {
                text: `Transcribe the spoken borrower audio verbatim for a loan KFS assistant. Preferred language hint: ${BCP47_MAP[lang] || 'en-IN'} (may include Manglish, Hinglish, Tanglish, Malayalam, Hindi, Tamil, or English). Return only the plain transcript text.`
              },
              {
                inlineData: {
                  mimeType: mimeType || 'audio/webm',
                  data: base64Audio
                }
              }
            ]
          }],
          generationConfig: { temperature: 0.0, maxOutputTokens: 200 }
        })
      });
      if (res.ok) {
        const data = await res.json();
        const transcript = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
        if (transcript) {
          return { ok: true, transcript, provider: 'gemini' };
        }
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

function createApp(options = {}) {
  const app = express();
  const dataDir = options.dataDir || path.join(__dirname, 'data');
  const auditFile = path.join(dataDir, 'audit-records.json');
  const ttsCache = new TtsLruCache(options.ttsCacheMax || 200);
  const ttsFetcher = options.ttsFetcher || fetchTtsAudio;
  const agentCaller = options.agentCaller || callGeminiAgent;
  const transcriber = options.transcriber || transcribeAudioServer;
  const isGeminiConfigured = options.isGeminiConfigured || (() => Boolean(getGeminiApiKey()));
  const isSarvamConfigured = options.isSarvamConfigured || (() => Boolean(getSarvamApiKey()));

  app.use(express.json({ limit: '2mb' }));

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
    const hasGemini = isGeminiConfigured();
    const hasSarvam = isSarvamConfigured();
    res.json({
      ok: true,
      service: 'kfs-vaani',
      mode: hasGemini ? 'hybrid_ai' : 'deterministic_only',
      gemini_configured: hasGemini,
      sarvam_configured: hasSarvam,
      timestamp: new Date().toISOString()
    });
  });

  // Same-origin TTS Proxy with in-memory LRU cache (supports ml, ta, hi, en; <= 220 chars)
  app.get('/api/tts', async (req, res) => {
    const rawLang = String(req.query.lang || 'ml').split('-')[0].toLowerCase().trim();
    const text = String(req.query.q || '').trim();

    if (!['ml', 'ta', 'hi', 'en'].includes(rawLang)) {
      return res.status(400).json({ error: 'Unsupported lang. Must be one of: ml, ta, hi, en.' });
    }
    if (!text) {
      return res.status(400).json({ error: 'Missing required query parameter q.' });
    }
    if (text.length > 220) {
      return res.status(400).json({ error: 'Query text exceeds 220 character limit.' });
    }

    const cacheKey = `${rawLang}::${text}`;
    const cached = ttsCache.get(cacheKey);
    if (cached) {
      res.set('Content-Type', cached.contentType);
      res.set('Cache-Control', 'public, max-age=86400');
      res.set('X-TTS-Cache', 'HIT');
      return res.send(cached.buffer);
    }

    try {
      const audio = await ttsFetcher(rawLang, text);
      if (!audio || !audio.buffer || !audio.buffer.length) {
        return res.status(502).json({ error: 'Empty TTS response' });
      }
      const entry = {
        buffer: audio.buffer,
        contentType: audio.contentType || 'audio/mpeg'
      };
      ttsCache.set(cacheKey, entry);
      res.set('Content-Type', entry.contentType);
      res.set('Cache-Control', 'public, max-age=86400');
      res.set('X-TTS-Cache', 'MISS');
      return res.send(entry.buffer);
    } catch (err) {
      return res.status(502).json({ error: 'TTS upstream unavailable', detail: err.message });
    }
  });

  // Universal audio transcription fallback for browsers without SpeechRecognition
  app.post(
    '/api/transcribe',
    express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '10mb' }),
    async (req, res) => {
      const lang = String(req.query.lang || req.headers['x-kfs-lang'] || 'en').split('-')[0].toLowerCase();
      let audioBuffer = null;
      let mimeType = String(req.headers['content-type'] || 'audio/webm').split(';')[0].trim();

      if (Buffer.isBuffer(req.body) && req.body.length > 0) {
        audioBuffer = req.body;
      } else if (req.body && typeof req.body === 'object' && req.body.audioBase64) {
        audioBuffer = Buffer.from(String(req.body.audioBase64), 'base64');
        mimeType = String(req.body.mimeType || 'audio/webm');
      }

      if (!isSarvamConfigured() && !isGeminiConfigured()) {
        return res.json({
          ok: false,
          mode: 'deterministic_only',
          fallback: 'text_input',
          message: 'Voice transcription requires SARVAM_API_KEY or GEMINI_API_KEY; please type your question or use the sample chips.'
        });
      }

      if (!audioBuffer || !audioBuffer.length) {
        return res.status(400).json({ ok: false, error: 'Empty audio payload' });
      }

      try {
        const result = await transcriber(audioBuffer, mimeType, lang);
        if (result && result.ok && result.transcript) {
          return res.json(result);
        }
        return res.json({
          ok: false,
          mode: 'hybrid_ai',
          fallback: 'text_input',
          message: 'Could not transcribe audio clearly; please edit or type your question.'
        });
      } catch (err) {
        return res.json({
          ok: false,
          mode: 'hybrid_ai',
          fallback: 'text_input',
          error: err.message
        });
      }
    }
  );

  // 24x7 Fact-Fenced Conversational Agent endpoint with Numeric Hallucination Guard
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

    // Step 1: Deterministic Sandwich — ALWAYS run QAEngine FIRST (0 LLM risk)
    const deterministicResult = QAEngine.processQuery(query, lang, activeKfs);
    if (deterministicResult.handler !== 'OUT_OF_SCOPE_ESCALATION') {
      return res.json({
        ...deterministicResult,
        source: 'deterministic_js',
        ai_used: false
      });
    }

    // Step 2: Optional Gemini AI for open-ended queries when GEMINI_API_KEY (or injected agentCaller) is configured
    if (isGeminiConfigured()) {
      try {
        const aiResult = await agentCaller({ query, lang, history, kfs: activeKfs });
        if (aiResult) {
          const summary = calculateLoanSummary(activeKfs);
          const lateTable = buildDeterministicLateTable(activeKfs);
          const guard = validateAgentNumbers(aiResult, activeKfs, summary, lateTable);
          if (!guard.valid) {
            console.warn('Numeric Hallucination Guard rejected AI reply. Unverified numbers:', guard.unverified);
            return res.json({
              ...deterministicResult,
              source: 'numeric_guard_fallback',
              ai_used: false,
              hallucination_guard_triggered: true,
              rejected_numbers: guard.unverified
            });
          }
          return res.json({
            ...aiResult,
            hallucination_guard_triggered: false
          });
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
  buildFactFencedSystemPrompt,
  buildAllowedNumbersSet,
  validateAgentNumbers,
  extractNumericTokens,
  TtsLruCache
};
