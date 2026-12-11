# KFS Vaani (കീ ഫാക്ട്സ് സ്റ്റേറ്റ്മെന്റ് വാണി / केएफएस वाणी / KFS வாணி)
### Vernacular Voice Acknowledgement Assistant for Digital Loan Key Facts Statements (KFS)

> **Regulatory Alignment**: Supplements the written Key Facts Statement (KFS) and e-Sign under Reserve Bank of India (RBI) Digital Lending Directives; does not replace them.

---

## 🌐 Live Demo

* **Hosted Production Demo (Railway):** **https://kfs-vaani-production.up.railway.app**
  * Runs with **Sarvam AI (Bulbul TTS / Saarika STT) + Google Gemini 24×7 fact-fenced hybrid mode** live on the hosted URL.
  * You can also run `docker compose up --build` locally at **`http://localhost:8080`** with **zero API keys** (100% deterministic mode + same-origin server TTS fallback).

---

## 🌟 Architecture & Guardrails

1. **Deterministic Lender Data, Real IRR APR & 50% FOIR Guard (`kfs-data.js`)**
   - Default loan (`LENDER_KFS_DATA`): Radhika Nair — `unique_proposal_id: "PROP-BVMC-2026-9921"`, `kfs_validity_working_days: 3`, `loan_amount: ₹50,000`, `processing_fee: ₹3,000`, `net_disbursed: ₹47,000`, `monthly_emi: ₹4,600`, `tenure_months: 12`, `late_fee_per_day: ₹150`, `cooling_off_days: 3`, `foreclosure_charge: ₹0`, `annual_percentage_rate: "18.5% p.a."`, `first_emi_date: "05-Jan-2027"`, `disbursal_bank_account: "State Bank of India (A/C ending in 4921)"`, `direct_bank_disbursal_verified: true`, and `grievance_redressal_officer`.
   - Includes `calculateEffectiveAPR(netDisbursed, monthlyEmi, tenureMonths)` IRR solver (computing `30.78% p.a.` on ₹47,000 net disbursed vs `18.5% p.a.` nominal rate on ₹50,000 and automatically flagging **APR Mismatch Warning** when printed APR is lower), **`calculateFOIR()` 50% Debt-Burden Alert**, `calculateCoolingOffPayoff()`, `calculateLateFee()`, and `calculateLoanSummary()`.
   - Regulatory Baselines (`RBI_REGULATORY_BASELINES`): `RBI KFS Circular Apr 15, 2024`, `RBI Digital Lending Directions 2025`, `RBI Penal Charges Fair Lending Practice`, `RBI Nov 2026 Pseudo-Consent Guidance`.
   - Supports multi-loan profiles (`SAMPLE_KFS_PROFILES`), custom KFS JSON testing, and a **Lender ROI** unit-economics tab (`₹10/loan` vs `₹85` manual call verification) in the Judge / Lender Inspector Drawer.
   - Zero LLM invention or modification of rupee figures, formulas, or KFS terms.

2. **Deterministic Q&A First + Optional 24×7 Fact-Fenced Hybrid AI (`qa-engine.js` & `server.js`)**
   - **Zero-Key Deterministic Mode (Default)**: `QAEngine.processQuery()` runs first on every question using word-boundary regexes (`extractDays` for 1–365 days across English, Malayalam, Hindi, Tamil, and Manglish/Hinglish/Tanglish variants), polite clarification when delay days are missing (`needs_clarification: true`), RBI-compliant FAQs (Penal charge non-capitalization rule, Cooling-off exit payoff for `N` days held with proportionate APR + ₹0 penalty, Foreclosure, Processing Fee/Net Cash, Nominal vs True RBI IRR APR, **50% FOIR Debt Burden**, **RBI Anti-Snooping Data Privacy**, **Authorized Recovery Agent 8 AM–7 PM Limits**, **Credit Bureau CIBIL/CIC Reporting**, Monthly EMI & Total Repayable, First EMI Date, Disbursal Bank/Mode, Grievance Redressal Officer, and Hidden Fees protection), and non-blocking Human Loan Officer escalation.
   - `server.js` — Express server serving static assets, `GET /api/tts` same-origin TTS proxy (with in-memory LRU cache, HTTP `Range`/`206` support for mobile Safari, & optional `SARVAM_API_KEY` Bulbul / `en-IN` Google TTS fallback), `POST /api/transcribe` audio fallback, `POST /api/agent` with deterministic-first routing + Numeric Hallucination Guard, `POST /api/audit`, `GET /api/qr/:sessionId`, and `GET /receipt/:sessionId` borrower take-home receipt & audio replay page.
   - `audio-engine.js` — Universal cross-device audio: gesture-unlocked single `sharedAudio` element, same-origin `/api/tts` proxy across all 4 languages (`ml`, `ta`, `hi`, `en`), strict native-voice check (never sends `ml`/`ta`/`hi` to English SAPI), sentence-boundary chunking (`<=150` chars), and caption fallback if offline.
   - `speech-recognition.js` — Native `SpeechRecognition` with automatic `MediaRecorder` + `POST /api/transcribe` fallback on `unsupported` / `service-not-allowed`, and smooth text-input fallback in zero-key mode.

3. **Voice + Screen Together Across 4 Languages (`translations.js`, `audio-engine.js`)**
   - Supports **Malayalam (മലയാളം - priority)**, **English**, **Hindi (हिन्दी)**, and **Tamil (தமிழ்)**.
   - Preserves high-contrast visual digits (`₹50,000`, `₹47,000`, `₹450`) while speaking numbers in Malayalam/Tamil words (`ML_FEE_WORDS`, `TA_FEE_WORDS`).
   - `AudioEngine.hasNativeVoiceFor()` uses strict BCP-47 language tag and full-keyword matching so regional TTS cleanly uses the `Audio()` online fallback when Windows lacks native `ml-IN` or `ta-IN` voices, with caption-only fallback if offline.

4. **Voice Teach-Back & Hard Consent/Hold Gate (`app.js`)**
   - **Screen 3**: Hold/Tap-to-Speak mic, editable text input + Send button, 5 quick sample question chips, and a multi-turn conversation thread (`#qa-response-area`).
   - **Screen 4**: Non-blocking 2-question scenario check with **Voice Teach-Back** (`QAEngine.parseSpokenAmount` parsing digits and vernacular number words) alongside tap fallback buttons.
   - **Screen 5**: Enforces `disbursal_status: "HOLD_FOR_HUMAN_AGENT"` and disables direct e-Sign completion whenever `human_agent_needed === true` or a scenario check is failed twice; computes real canonical SHA-256 (`crypto.subtle.digest('SHA-256', ...)`) with an on-screen **Verify Record Integrity** check, **QR Code Take-Home Receipt** (`/receipt/:sessionId`), and server persistence via `POST /api/audit` (`data/audit-records.json`).

---

## 🐳 Docker Setup & Local Execution

> [!NOTE]
> **Zero Required API Keys**: `docker compose up --build` boots cleanly on `http://localhost:8080` with **0 API keys** and **no `.env` file required**.

### 1. Run with Docker Compose (Zero-Key Deterministic Mode)

```bash
docker compose up --build -d
# Open http://localhost:8080
```

To enable the optional **Sarvam AI + Gemini 24×7 Hybrid Agent** mode locally, copy `.env.example` to `.env` and set your keys:

```bash
cp .env.example .env
# Edit .env and add SARVAM_API_KEY and/or GEMINI_API_KEY
docker compose up --build -d
```

To stop the container:
```bash
docker compose down
```

### 2. Run Directly with Node.js (v20+)

```bash
npm install
npm start
# Open http://localhost:8080
```

### 3. Automated Testing (`npm test` & Playwright `npm run test:e2e`)

```bash
# Unit & Express API regression tests (node --test tests/*.test.js)
npm test

# Install Chromium once for browser E2E, then run Desktop (1280x800) + Mobile (390x844) E2E suite
npx playwright install chromium
npm run test:e2e
```

---

## 📂 File Structure

```text
kfs-vaani/
├── .github/workflows/ci.yml   # GitHub Actions CI (npm test, Playwright E2E, Docker build check)
├── Dockerfile                 # Node 20 Alpine image running Express server on port 8080
├── docker-compose.yml         # Maps 8080:8080 with optional GEMINI_API_KEY / SARVAM_API_KEY
├── package.json               # Express & qrcode deps + Playwright devDependency & test scripts
├── .env.example               # PORT=8080 and optional GEMINI_API_KEY / SARVAM_API_KEY (empty by default)
├── server.js                  # Express static server, /api/tts, /api/transcribe, /api/agent, /api/audit, /api/qr, /receipt
├── index.html                 # Mobile-first 5-screen HTML shell & Judge Inspector drawer
├── styles.css                 # High-contrast 48px+ styling, 100dvh + safe-area-inset-bottom
├── kfs-data.js                # KFS dataset, multi-loan profiles, IRR APR & FOIR math, SHA-256 helpers
├── translations.js            # Malayalam, English, Hindi, Tamil UI & TTS scripts
├── qa-engine.js               # Deterministic rule-based Q&A, day/amount parsers (Node + Browser)
├── audio-engine.js            # Gesture-unlocked sharedAudio, same-origin /api/tts, Chrome WebSpeech fix
├── speech-recognition.js      # Web Speech API + MediaRecorder /api/transcribe universal fallback
├── app.js                     # 5-screen state machine, voice teach-back, hold gate, Inspector & ROI
├── tests/
│   ├── qa-engine.test.js      # Automated unit & API regression tests (npm test)
│   └── e2e.mjs                # Playwright Desktop & Mobile 5-screen E2E suite (npm run test:e2e)
└── README.md                  # Live demo, CI/test docs & run instructions
```
