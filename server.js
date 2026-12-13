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
const QRCode = require('qrcode');
const multer = require('multer');

const {
  RBI_REGULATORY_BASELINES,
  LENDER_KFS_DATA,
  normalizeKFS,
  calculateLateFee,
  calculateLoanSummary,
  evaluateRbiComplianceFirewall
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
  if (summary && typeof summary === 'object') {
    if (Number.isFinite(Number(summary.total_repayable))) allowed.add(Number(summary.total_repayable));
    if (Number.isFinite(Number(summary.total_interest))) allowed.add(Number(summary.total_interest));
    if (Number.isFinite(Number(summary.total_credit_cost))) allowed.add(Number(summary.total_credit_cost));
  }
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
 * Validate every number in AI headline, display_text & spoken_text against verified deterministic numbers.
 * Rejects any reply containing unverified rupee figures, percentages, or day counts (and masked PII digits).
 */
function validateAgentNumbers(aiResult, kfs, summary, lateTable) {
  const allowed = buildAllowedNumbersSet(kfs, summary, lateTable);
  const textToCheck = `${aiResult.headline || ''} ${aiResult.display_text || ''} ${aiResult.spoken_text || ''}`;
  const foundNumbers = extractNumericTokens(textToCheck);
  const unverified = foundNumbers.filter(n => !allowed.has(n));
  return {
    valid: unverified.length === 0,
    foundNumbers,
    unverified
  };
}

/**
 * DPDP 2025 / RBI Privacy Redaction Layer
 * Strips borrower PII before sending any KFS payload to external LLM APIs.
 */
function redactPiiForExternalLlm(kfs) {
  if (!kfs || typeof kfs !== 'object') return {};
  const redacted = JSON.parse(JSON.stringify(kfs));
  if ('borrower_name' in redacted) redacted.borrower_name = '[BORROWER]';
  if ('borrower_phone' in redacted) redacted.borrower_phone = '[MASKED_PHONE]';
  if ('borrower_id' in redacted) redacted.borrower_id = '[BORROWER_ID]';
  if ('disbursal_bank_account' in redacted) redacted.disbursal_bank_account = '[MASKED_ACCOUNT]';
  return redacted;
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

  const redactedKfs = redactPiiForExternalLlm(kfs);
  const summary = calculateLoanSummary(redactedKfs);
  const lateTable = buildDeterministicLateTable(redactedKfs);
  const systemPrompt = buildFactFencedSystemPrompt(redactedKfs, summary, lateTable, lang);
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

  const ttsLang = lang === 'en' ? 'en-IN' : lang;
  const chunks = splitTtsTextForUpstream(text, 180);
  const buffers = [];
  let resolvedContentType = 'audio/mpeg';

  for (const chunk of chunks) {
    const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${encodeURIComponent(ttsLang)}&client=tw-ob&q=${encodeURIComponent(chunk)}`;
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
      resolvedContentType = upstream.headers.get('content-type') || resolvedContentType;
      buffers.push(buf);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    buffer: buffers.length === 1 ? buffers[0] : Buffer.concat(buffers),
    contentType: resolvedContentType,
    provider: 'google_tts'
  };
}

function splitTtsTextForUpstream(text, maxLen = 180) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length <= maxLen) return clean ? [clean] : [];
  const pieces = clean.split(/([.!?।\n]+)/);
  const sentences = [];
  for (let i = 0; i < pieces.length; i += 2) {
    const seg = ((pieces[i] || '') + (pieces[i + 1] || '')).trim();
    if (seg) sentences.push(seg);
  }
  const chunks = [];
  let current = '';
  for (const sentence of sentences) {
    if (sentence.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const words = sentence.split(/\s+/);
      let line = '';
      for (const word of words) {
        if ((line + ' ' + word).trim().length > maxLen && line) {
          chunks.push(line.trim());
          line = word;
        } else {
          line = (line + ' ' + word).trim();
        }
      }
      if (line) chunks.push(line.trim());
      continue;
    }
    if ((current + ' ' + sentence).trim().length > maxLen && current) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current = (current + ' ' + sentence).trim();
    }
  }
  if (current) chunks.push(current.trim());
  return chunks.length ? chunks : [clean.slice(0, maxLen)];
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

async function parseKfsDocumentWithGemini(fileBuffer, mimeType, filename) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const prompt = [
    'Extract structured RBI Key Facts Statement (KFS) loan parameters from this uploaded JPG/PNG/PDF document.',
    'DPDP PRIVACY RULE: Do NOT output real borrower personal PII. ALWAYS set "borrower_name": "[BORROWER]", "borrower_phone": "[MASKED_PHONE]", and "disbursal_bank_account": "[MASKED_ACCOUNT]".',
    'Return strictly valid JSON with numeric fields where present:',
    '{"loan_id","unique_proposal_id","lender_name","lender_rbi_registration","borrower_name","borrower_phone","disbursal_bank_account","disbursal_mode","loan_amount","processing_fee","net_disbursed","monthly_emi","tenure_months","late_fee_per_day","cooling_off_days","foreclosure_charge","annual_percentage_rate","nominal_interest_rate","declared_monthly_income","kfs_validity_working_days","first_emi_date"}',
    `Source filename hint (ignore PII): ${String(filename || 'kfs-document').slice(0, 80)}`
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType: mimeType || 'image/jpeg', data: fileBuffer.toString('base64') } }
          ]
        }],
        generationConfig: {
          temperature: 0.0,
          maxOutputTokens: 700,
          responseMimeType: 'application/json'
        }
      })
    });
    if (!res.ok) {
      throw new Error(`Gemini Vision HTTP ${res.status}`);
    }
    const payload = await res.json();
    const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    const extracted = JSON.parse(cleaned);
    return redactPiiForExternalLlm(extracted);
  } finally {
    clearTimeout(timer);
  }
}

function createApp(options = {}) {
  const app = express();
  const dataDir = options.dataDir || path.join(__dirname, 'data');
  const auditFile = path.join(dataDir, 'audit-records.json');
  const ttsCache = new TtsLruCache(options.ttsCacheMax || 200);
  const receiptStore = new Map();
  const ttsFetcher = options.ttsFetcher || fetchTtsAudio;
  const agentCaller = options.agentCaller || callGeminiAgent;
  const transcriber = options.transcriber || transcribeAudioServer;
  const kfsParser = options.kfsParser || parseKfsDocumentWithGemini;
  const isGeminiConfigured = options.isGeminiConfigured || (() => Boolean(getGeminiApiKey()));
  const isSarvamConfigured = options.isSarvamConfigured || (() => Boolean(getSarvamApiKey()));

  function escapeXmlServer(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  const uploadKfs = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const mime = String(file.mimetype || '').toLowerCase();
      const name = String(file.originalname || '').toLowerCase();
      const allowedMime = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'].includes(mime);
      const allowedExt = /\.(jpe?g|png|pdf)$/.test(name);
      if (allowedMime || allowedExt) {
        return cb(null, true);
      }
      return cb(new Error('Unsupported KFS file type. Upload JPG, PNG, or PDF (max 5 MB).'));
    }
  });

  function escapeHtmlServer(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function findAuditRecordById(sessionId) {
    if (!sessionId) return null;
    if (receiptStore.has(sessionId)) return receiptStore.get(sessionId);
    try {
      if (fs.existsSync(auditFile)) {
        const parsed = JSON.parse(fs.readFileSync(auditFile, 'utf8'));
        if (Array.isArray(parsed)) {
          const found = parsed.find(r => r && r.session_id === sessionId);
          if (found) {
            receiptStore.set(sessionId, found);
            return found;
          }
        }
      }
    } catch (_) {}
    return null;
  }

  function formatInrServer(val) {
    const n = Number(val);
    return Number.isFinite(n) ? `₹${n.toLocaleString('en-IN')}` : '₹0';
  }

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: false }));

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

  app.get('/docs/pitch-deck.html', (req, res) => {
    const deckPath = path.join(__dirname, 'docs', 'pitch-deck.html');
    if (fs.existsSync(deckPath)) {
      return res.sendFile(deckPath);
    }
    return res.status(404).send('Pitch deck not found');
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

  function sendTtsAudioResponse(req, res, entry, cacheStatus) {
    const total = entry.buffer.length;
    res.set('Content-Type', entry.contentType);
    res.set('Cache-Control', 'public, max-age=86400');
    res.set('Accept-Ranges', 'bytes');
    res.set('X-TTS-Cache', cacheStatus);

    const rangeHeader = req.headers.range;
    if (typeof rangeHeader === 'string' && rangeHeader.trim()) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (!match || (match[1] === '' && match[2] === '')) {
        res.set('Content-Range', `bytes */${total}`);
        return res.status(416).end();
      }
      let start;
      let end;
      if (match[1] === '') {
        const suffixLen = Number(match[2]);
        if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
          res.set('Content-Range', `bytes */${total}`);
          return res.status(416).end();
        }
        start = Math.max(0, total - suffixLen);
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] === '' ? total - 1 : Math.min(Number(match[2]), total - 1);
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || start > end) {
        res.set('Content-Range', `bytes */${total}`);
        return res.status(416).end();
      }
      const chunk = entry.buffer.subarray(start, end + 1);
      res.status(206);
      res.set('Content-Range', `bytes ${start}-${end}/${total}`);
      res.set('Content-Length', String(chunk.length));
      return res.send(chunk);
    }

    res.set('Content-Length', String(total));
    return res.send(entry.buffer);
  }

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
      return sendTtsAudioResponse(req, res, cached, 'HIT');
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
      return sendTtsAudioResponse(req, res, entry, 'MISS');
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
        ai_used: false,
        pii_redacted: true
      });
    }

    // Step 2: Optional Gemini AI for open-ended queries when GEMINI_API_KEY (or injected agentCaller) is configured
    if (isGeminiConfigured()) {
      try {
        const redactedKfs = redactPiiForExternalLlm(activeKfs);
        const aiResult = await agentCaller({ query, lang, history, kfs: redactedKfs });
        if (aiResult) {
          const summary = calculateLoanSummary(activeKfs);
          const lateTable = buildDeterministicLateTable(activeKfs);
          const guard = validateAgentNumbers(aiResult, redactedKfs, summary, lateTable);
          if (!guard.valid) {
            console.warn('Numeric Hallucination Guard rejected AI reply. Unverified numbers:', guard.unverified);
            return res.json({
              ...deterministicResult,
              source: 'numeric_guard_fallback',
              ai_used: false,
              pii_redacted: true,
              hallucination_guard_triggered: true,
              rejected_numbers: guard.unverified
            });
          }
          return res.json({
            ...aiResult,
            pii_redacted: true,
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
      ai_used: false,
      pii_redacted: true
    });
  });

  // Real KFS Photo / PDF Scanner + 12-Point RBI Compliance Firewall
  app.post('/api/parse-kfs', (req, res) => {
    uploadKfs.any()(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res.status(400).json({ ok: false, error: uploadErr.message, pii_redacted: true });
      }
      const file = (Array.isArray(req.files) && req.files[0]) ? req.files[0] : req.file;
      if (!file || !file.buffer || !file.buffer.length) {
        return res.status(400).json({ ok: false, error: 'Missing KFS JPG/PNG/PDF upload file.', pii_redacted: true });
      }

      if (!isGeminiConfigured() && !options.kfsParser) {
        return res.json({
          ok: false,
          mode: 'deterministic_only',
          pii_redacted: true,
          message: 'KFS document scanning requires GEMINI_API_KEY; load sample presets or custom JSON in the Judge Inspector.'
        });
      }

      try {
        const extracted = await kfsParser(file.buffer, file.mimetype, file.originalname);
        const redactedExtracted = redactPiiForExternalLlm(extracted || {});
        const normalized = redactPiiForExternalLlm(normalizeKFS(redactedExtracted));
        const summary = calculateLoanSummary(normalized);
        const firewall = evaluateRbiComplianceFirewall(normalized);
        return res.json({
          ok: true,
          mode: 'hybrid_ai',
          pii_redacted: true,
          filename: file.originalname,
          kfs: normalized,
          summary,
          firewall
        });
      } catch (err) {
        return res.status(422).json({
          ok: false,
          mode: 'hybrid_ai',
          pii_redacted: true,
          error: 'Could not extract structured KFS terms cleanly: ' + err.message
        });
      }
    });
  });

  // Optional Twilio TwiML Voice Webhooks (zero API keys needed for webhook responses)
  app.post('/api/voice-call/start', (req, res) => {
    const body = req.body || {};
    const dtmfMap = { '1': 'ml', '2': 'hi', '3': 'ta', '4': 'en' };
    const reqLang = String(req.query.lang || body.lang || dtmfMap[String(body.Digits || '').trim()] || 'en').split('-')[0].toLowerCase();
    const lang = ['ml', 'hi', 'ta', 'en'].includes(reqLang) ? reqLang : 'en';
    const bcp = BCP47_MAP[lang] || 'en-IN';
    const kfs = LENDER_KFS_DATA;

    const intro = `Welcome to KFS Vaani pre-disbursal voice check for ${kfs.lender_name}. Sanctioned loan is ${kfs.loan_amount} rupees, processing fee ${kfs.processing_fee} rupees, cash reaching your bank is ${kfs.net_disbursed} rupees, and monthly EMI is ${kfs.monthly_emi} rupees for ${kfs.tenure_months} months. Ask a question now, or say late fee or cooling off.`;
    const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="speech dtmf" action="/api/voice-call/turn?lang=${encodeURIComponent(lang)}" method="POST" speechTimeout="auto" language="${escapeXmlServer(bcp)}">
    <Say language="${escapeXmlServer(bcp)}">${escapeXmlServer(intro)}</Say>
  </Gather>
  <Say language="${escapeXmlServer(bcp)}">Thank you for calling KFS Vaani.</Say>
</Response>`;
    return res.status(200).type('application/xml; charset=utf-8').send(twiml);
  });

  app.post('/api/voice-call/turn', async (req, res) => {
    const body = req.body || {};
    const reqLang = String(req.query.lang || body.lang || 'en').split('-')[0].toLowerCase();
    const lang = ['ml', 'hi', 'ta', 'en'].includes(reqLang) ? reqLang : 'en';
    const bcp = BCP47_MAP[lang] || 'en-IN';
    const query = String(body.SpeechResult || body.query || body.Digits || '').trim();

    let reply = QAEngine.processQuery(query || 'emi', lang, LENDER_KFS_DATA);
    if (reply.handler === 'OUT_OF_SCOPE_ESCALATION' && isGeminiConfigured()) {
      try {
        const redactedKfs = redactPiiForExternalLlm(LENDER_KFS_DATA);
        const aiResult = await agentCaller({ query, lang, history: [], kfs: redactedKfs });
        if (aiResult) {
          const summary = calculateLoanSummary(LENDER_KFS_DATA);
          const lateTable = buildDeterministicLateTable(LENDER_KFS_DATA);
          if (validateAgentNumbers(aiResult, LENDER_KFS_DATA, summary, lateTable).valid) {
            reply = aiResult;
          }
        }
      } catch (_) {}
    }

    const spoken = reply.spoken_text || reply.display_text || 'Routed to a human loan officer.';
    const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say language="${escapeXmlServer(bcp)}">${escapeXmlServer(spoken)}</Say>
  <Gather input="speech dtmf" action="/api/voice-call/turn?lang=${encodeURIComponent(lang)}" method="POST" speechTimeout="auto" language="${escapeXmlServer(bcp)}">
    <Say language="${escapeXmlServer(bcp)}">Ask another question or hang up when done.</Say>
  </Gather>
</Response>`;
    return res.status(200).type('application/xml; charset=utf-8').send(twiml);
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

      receiptStore.set(record.session_id, storedEntry);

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
        server_receipt_sha256: storedEntry.server_receipt_sha256,
        receipt_path: `/receipt/${encodeURIComponent(record.session_id)}`
      });
    } catch (err) {
      return res.status(500).json({ saved: false, error: err.message });
    }
  });

  function maskAuditRecordPii(rec) {
    if (!rec || typeof rec !== 'object') return rec;
    const copy = JSON.parse(JSON.stringify(rec));
    if ('borrower_name' in copy) copy.borrower_name = '[BORROWER_REDACTED]';
    if ('borrower_phone' in copy) copy.borrower_phone = '[MASKED_PHONE]';
    if ('borrower_id' in copy) copy.borrower_id = '[BORROWER_ID_REDACTED]';
    if ('disbursal_bank_account' in copy) copy.disbursal_bank_account = '[MASKED_ACCOUNT]';
    if (copy.terms_covered && typeof copy.terms_covered === 'object' && 'disbursal_bank_account' in copy.terms_covered) {
      copy.terms_covered.disbursal_bank_account = '[MASKED_ACCOUNT]';
    }
    return copy;
  }

  app.get('/api/audit', (req, res) => {
    try {
      const expectedToken = String(process.env.LENDER_AUDIT_TOKEN || process.env.DASHBOARD_PIN || '').trim();
      const suppliedToken = String(req.headers['x-audit-token'] || req.query.pin || '').trim();
      const authorizedFullView = Boolean(expectedToken && suppliedToken && suppliedToken === expectedToken);

      if (!fs.existsSync(auditFile)) {
        return res.json({ count: 0, pii_masked: !authorizedFullView, records: [] });
      }
      const parsed = JSON.parse(fs.readFileSync(auditFile, 'utf8'));
      const records = Array.isArray(parsed) ? parsed : [];
      const outputRecords = authorizedFullView ? records : records.map(maskAuditRecordPii);
      return res.json({ count: outputRecords.length, pii_masked: !authorizedFullView, records: outputRecords });
    } catch (err) {
      return res.status(500).json({ count: 0, records: [], error: err.message });
    }
  });

  // QR Code SVG generator for borrower Take-Home KFS Receipt
  app.get('/api/qr/:sessionId', async (req, res) => {
    const sessionId = String(req.params.sessionId || '').trim();
    if (!sessionId || !/^[A-Za-z0-9_-]{3,80}$/.test(sessionId)) {
      return res.status(400).json({ error: 'Invalid sessionId' });
    }

    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = req.get('host') || `localhost:${parseInt(process.env.PORT, 10) || 8080}`;
    const receiptUrl = `${proto}://${host}/receipt/${encodeURIComponent(sessionId)}`;

    try {
      if (req.query.format === 'dataurl') {
        const dataUrl = await QRCode.toDataURL(receiptUrl, {
          margin: 1,
          width: 176,
          color: { dark: '#0f172a', light: '#ffffff' }
        });
        return res.json({ ok: true, session_id: sessionId, url: receiptUrl, dataUrl });
      }

      const svg = await QRCode.toString(receiptUrl, {
        type: 'svg',
        margin: 1,
        width: 176,
        color: { dark: '#0f172a', light: '#ffffff' }
      });
      res.set('Content-Type', 'image/svg+xml; charset=utf-8');
      res.set('Cache-Control', 'no-store');
      return res.send(svg);
    } catch (err) {
      return res.status(500).json({ error: 'Failed to generate QR code', detail: err.message });
    }
  });

  // Borrower Take-Home Digital Receipt + Audio Replay Page
  app.get('/receipt/:sessionId', (req, res) => {
    const sessionId = String(req.params.sessionId || '').trim();
    const record = findAuditRecordById(sessionId);

    if (!record) {
      return res.status(404).type('text/html; charset=utf-8').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>KFS Receipt Not Found | KFS Vaani</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 16px; }
    .box { max-width: 440px; width: 100%; background: #ffffff; color: #0f172a; border-radius: 16px; padding: 24px; box-shadow: 0 10px 30px rgba(0,0,0,0.3); }
    a { display: inline-block; margin-top: 14px; background: #1e3a8a; color: #fff; text-decoration: none; padding: 10px 16px; border-radius: 10px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="box">
    <h2>Receipt Not Found</h2>
    <p>Session <code>${escapeHtmlServer(sessionId)}</code> has not been saved yet or expired.</p>
    <a href="/">Open KFS Vaani</a>
  </div>
</body>
</html>`);
    }

    const terms = record.terms_covered || {};
    const gro = record.grievance_redressal_officer || { name: 'Meera Menon', phone: '+91 1800-419-5521' };
    const langCode = String(record.language_code || 'en-IN').split('-')[0].toLowerCase();
    const ttsLang = ['ml', 'ta', 'hi', 'en'].includes(langCode) ? langCode : 'en';
    const isHeld = record.disbursal_status === 'HOLD_FOR_HUMAN_AGENT';

    let replayText = `KFS Vaani receipt for ${record.borrower_name || 'borrower'}. Loan amount ${terms.loan_amount || 0} rupees, processing fee ${terms.processing_fee || 0} rupees, cash reaching your bank ${terms.net_disbursed || 0} rupees, monthly EMI ${terms.monthly_emi || 0} rupees for ${terms.tenure_months || 0} months. Late fee is ${terms.late_fee_per_day || 0} rupees per day and foreclosure charge is ${terms.foreclosure_charge || 0} rupees.`;
    if (ttsLang === 'ml') {
      replayText = `കെ എഫ് എസ് വാണി രസീത്. മൊത്തം വായ്പ തുക ${terms.loan_amount || 0} രൂപ, പ്രോസസ്സിംഗ് ഫീസ് ${terms.processing_fee || 0} രൂപ, ബാങ്കിൽ എത്തുന്ന തുക ${terms.net_disbursed || 0} രൂപ, പ്രതിമാസ തവണ ${terms.monthly_emi || 0} രൂപ, കാലാവധി ${terms.tenure_months || 0} മാസം. വൈകിയാൽ ദിവസേന ${terms.late_fee_per_day || 0} രൂപ പിഴ, ഫോർക്ലോഷർ ചാർജ് ${terms.foreclosure_charge || 0} രൂപ.`;
    } else if (ttsLang === 'hi') {
      replayText = `केएफएस वाणी रसीद। कुल लोन राशि ${terms.loan_amount || 0} रुपये, प्रोसेसिंग फीस ${terms.processing_fee || 0} रुपये, बैंक खाते में आने वाली राशि ${terms.net_disbursed || 0} रुपये, मासिक किस्त ${terms.monthly_emi || 0} रुपये, अवधि ${terms.tenure_months || 0} महीने। विलंब शुल्क ${terms.late_fee_per_day || 0} रुपये प्रतिदिन और फोरक्लोजर शुल्क ${terms.foreclosure_charge || 0} रुपये है।`;
    } else if (ttsLang === 'ta') {
      replayText = `KFS வாணி ரசீது. மொத்த கடன் தொகை ${terms.loan_amount || 0} ரூபாய், செயலாக்கக் கட்டணம் ${terms.processing_fee || 0} ரூபாய், வங்கியில் சேரும் பணம் ${terms.net_disbursed || 0} ரூபாய், மாதத் தவணை ${terms.monthly_emi || 0} ரூபாய், கால அளவு ${terms.tenure_months || 0} மாதங்கள். தாமதக் கட்டணம் நாள் ஒன்றுக்கு ${terms.late_fee_per_day || 0} ரூபாய், முன்கூட்டியே அடைப்பு கட்டணம் ${terms.foreclosure_charge || 0} ரூபாய்.`;
    }

    const html = `<!DOCTYPE html>
<html lang="${escapeHtmlServer(ttsLang)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>KFS Receipt ${escapeHtmlServer(record.session_id)} | KFS Vaani</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #0f172a; padding: 16px; display: flex; justify-content: center; }
    .card { max-width: 460px; width: 100%; background: #ffffff; border-radius: 18px; overflow: hidden; box-shadow: 0 12px 32px rgba(0,0,0,0.35); }
    .hdr { background: linear-gradient(135deg, #0f172a, #1e3a8a); color: #ffffff; padding: 18px; }
    .hdr h1 { font-size: 18px; margin-bottom: 4px; }
    .hdr p { font-size: 12px; opacity: 0.85; }
    .body { padding: 16px; display: flex; flex-direction: column; gap: 12px; }
    .pill { display: inline-block; padding: 5px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
    .pill-ok { background: #ecfdf5; color: #065f46; border: 1px solid #10b981; }
    .pill-hold { background: #fffbeb; color: #92400e; border: 1px solid #f59e0b; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .metric { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px; }
    .metric span { display: block; font-size: 11px; color: #475569; font-weight: 600; }
    .metric strong { font-size: 17px; color: #0f172a; }
    .meta { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px; font-size: 12px; line-height: 1.5; word-break: break-all; }
    .btn { border: none; border-radius: 12px; padding: 13px 16px; font-size: 15px; font-weight: 700; cursor: pointer; width: 100%; }
    .btn-primary { background: #1e3a8a; color: #ffffff; }
    .btn-link { display: block; text-align: center; background: #eff6ff; color: #1e3a8a; text-decoration: none; border-radius: 12px; padding: 11px 16px; font-weight: 700; font-size: 14px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="hdr">
      <h1>KFS Vaani — Borrower Take-Home Receipt</h1>
      <p>Verified Pre-Disbursal Record · ${escapeHtmlServer(record.session_id)}</p>
    </div>
    <div class="body">
      <div>
        <span class="pill ${isHeld ? 'pill-hold' : 'pill-ok'}">${escapeHtmlServer(record.disbursal_status || 'PROCEED_TO_ESIGN')}</span>
      </div>
      <div class="grid">
        <div class="metric"><span>Loan Amount</span><strong>${escapeHtmlServer(formatInrServer(terms.loan_amount))}</strong></div>
        <div class="metric"><span>Processing Fee</span><strong>${escapeHtmlServer(formatInrServer(terms.processing_fee))}</strong></div>
        <div class="metric"><span>Cash in Bank (Net)</span><strong style="color:#047857;">${escapeHtmlServer(formatInrServer(terms.net_disbursed))}</strong></div>
        <div class="metric"><span>Monthly EMI</span><strong>${escapeHtmlServer(formatInrServer(terms.monthly_emi))} × ${escapeHtmlServer(String(terms.tenure_months || 12))}m</strong></div>
      </div>
      <div class="meta">
        <div><strong>Borrower:</strong> ${escapeHtmlServer(record.borrower_name || 'N/A')} (${escapeHtmlServer(record.loan_id || 'N/A')})</div>
        <div><strong>Language:</strong> ${escapeHtmlServer(record.language_used || 'English')} (${escapeHtmlServer(record.language_code || 'en-IN')})</div>
        <div><strong>True RBI APR (IRR):</strong> ${escapeHtmlServer(terms.true_rbi_irr_apr || 'N/A')} (Printed: ${escapeHtmlServer(terms.annual_percentage_rate || 'N/A')})</div>
        <div><strong>Late Fee / Cooling-Off / Foreclosure:</strong> ${escapeHtmlServer(formatInrServer(terms.late_fee_per_day))}/day · ${escapeHtmlServer(String(terms.cooling_off_days ?? 3))} days · ${escapeHtmlServer(formatInrServer(terms.foreclosure_charge))}</div>
        <div><strong>GRO Helpline:</strong> ${escapeHtmlServer(gro.name)} (${escapeHtmlServer(gro.phone)})</div>
        <div><strong>Consent Time:</strong> ${escapeHtmlServer(record.consent_timestamp || 'Captured')}</div>
        <div><strong>SHA-256 Checksum:</strong> <code>${escapeHtmlServer(record.integrity_checksum || record.server_receipt_sha256 || '')}</code></div>
      </div>
      <button type="button" id="receipt-replay-btn" class="btn btn-primary">Replay Spoken KFS Summary</button>
      <div id="receipt-audio-status" style="font-size:12px; color:#475569; text-align:center;"></div>
      <a href="/" class="btn-link">Back to KFS Vaani</a>
    </div>
  </div>
  <script>
    (function() {
      var btn = document.getElementById('receipt-replay-btn');
      var statusEl = document.getElementById('receipt-audio-status');
      var text = ${JSON.stringify(replayText).replace(/</g, '\\u003c')};
      var lang = ${JSON.stringify(ttsLang).replace(/</g, '\\u003c')};
      var audio = new Audio();
      function splitText(str, max) {
        var words = str.split(/\\s+/), out = [], cur = '';
        for (var i = 0; i < words.length; i++) {
          if ((cur + ' ' + words[i]).trim().length <= max) { cur = (cur + ' ' + words[i]).trim(); }
          else { if (cur) out.push(cur); cur = words[i]; }
        }
        if (cur) out.push(cur);
        return out;
      }
      if (btn) {
        btn.addEventListener('click', function() {
          var chunks = splitText(text, 150), idx = 0;
          statusEl.textContent = 'Playing audio summary...';
          function next() {
            if (idx >= chunks.length) { statusEl.textContent = 'Replay complete.'; return; }
            audio.onended = next;
            audio.onerror = function() { statusEl.textContent = 'Audio unavailable.'; };
            audio.src = '/api/tts?lang=' + encodeURIComponent(lang) + '&q=' + encodeURIComponent(chunks[idx++]);
            audio.play().catch(function() { statusEl.textContent = 'Tap again to enable audio.'; });
          }
          next();
        });
      }
    })();
  </script>
</body>
</html>`;

    return res.status(200).type('text/html; charset=utf-8').send(html);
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
  redactPiiForExternalLlm,
  buildFactFencedSystemPrompt,
  buildAllowedNumbersSet,
  validateAgentNumbers,
  extractNumericTokens,
  TtsLruCache
};
