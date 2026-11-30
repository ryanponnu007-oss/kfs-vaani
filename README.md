# KFS Vaani (കീ ഫാക്ട്സ് സ്റ്റേറ്റ്മെന്റ് വാണി / केएफएस वाणी)
### Vernacular Voice Acknowledgement Assistant for Digital Loan Key Facts Statements (KFS)

> **Regulatory Alignment**: Supplements the written Key Facts Statement (KFS) and e-Sign under Reserve Bank of India (RBI) Digital Lending Directives; does not replace them.

---

## 🌟 Key Features & Strict Guardrails

1. **Deterministic Lender Data Only**
   - Strictly references the immutable lender KFS JSON object (`loan_amount: ₹50,000`, `processing_fee: ₹3,000`, `net_disbursed: ₹47,000`, `monthly_emi: ₹4,600`, `tenure_months: 12`, `late_fee_per_day: ₹150`, `cooling_off_days: 3`, `foreclosure_charge: ₹0`).
   - Zero LLM generation or estimation of financial values. All numbers come exclusively from the verified data model or deterministic JavaScript arithmetic.

2. **Zero-LLM Rule-Based Q&A Engine**
   - Pure keyword, regex, and intent pattern matching.
   - **Late Payment Calculator**: Deterministically parses delay days $N$ and computes $N \times ₹150$.
   - **Approved FAQ Lookup**: Answers questions about pre-closure (foreclosure charge is strictly ₹0) and cooling-off period (3 calendar days) directly from verified text.
   - **Out-of-Scope Escalation**: Queries outside verified facts trigger a *"Routed to a Human Loan Officer"* banner with zero guessing.

3. **Voice + Screen Together**
   - High-contrast, 48px+ thumb-friendly UI cards designed for small-town shopkeepers on budget Android phones.
   - Real-time Web Speech API audio synchronized with visual live captions and prominent rupee value cards to eliminate audio ambiguity in noisy environments.
   - Graceful fallback: If native regional TTS voices are absent in the OS/browser, caption-only mode and one-tap question chips keep the flow functional.

4. **Malayalam Speech Pronunciation & Fallback Engine**
   - **Visual vs Spoken**: High-contrast digits (`₹50,000, ₹3,000, ₹47,000, ₹4,600, ₹150, ₹450`) are kept on-screen for instant clarity, while every spoken TTS string writes all numbers in authentic Malayalam words (`അൻപതിനായിരം രൂപ, മൂവായിരം രൂപ, നാൽപ്പത്തിയേഴായിരം രൂപ, നാലായിരത്തി അറുന്നൂറ് രൂപ, പന്ത്രണ്ട് മാസം, നൂറ്റമ്പത് രൂപ, നാനൂറ്റമ്പത് രൂപ, മൂന്ന് ദിവസം, പൂജ്യം രൂപ`).
   - **Windows Regional Voice Fallback**: When `lang === 'ml'`, the engine queries `speechSynthesis.getVoices()` for an `ml-IN` voice. If Windows does not have a native Malayalam voice installed, an automatic `Audio()` online TTS fallback (`https://translate.google.com/translate_tts?ie=UTF-8&tl=ml&client=tw-ob&q=...`) plays crystal-clear vernacular speech, with automatic fallback to captions/Web Speech if offline.
   - **Card Tap-to-Speak**: Borrowers can tap any individual card on Screen 2 to hear its specific vernacular breakdown.

5. **Non-Blocking Safety Architecture**
   - Loan disbursal is never halted by comprehension checks.
   - In Screen 4 (Scenario Check), a borrower missing a question twice triggers `human_agent_needed: true` in the final audit record and continues forward to Screen 5.

6. **Multi-Vernacular Support**
   - **Malayalam (മലയാളം)** (Priority)
   - **English (India)**
   - **Hindi (हिन्दी)**
   - **Tamil (தமிழ்)**
   - All vernacular text marked: *"demo translation, to be checked by a native speaker"*.

7. **Collapsible Judge / Lender Inspector Drawer**
   - Bottom drawer accessible on every screen with live tabs:
     - **Raw KFS JSON**: The immutable lender data source.
     - **Real-Time Events**: Live log of intent parsing, function calls, and state transitions.
     - **Live Audit JSON**: Dynamic payload constructed in real time.
     - **Diagnostics & Fast Navigation**: Jump to any screen for fast evaluation.

---

## 📱 User Flow (Screens 1 to 5)

- **Screen 1: Language & Consent**
  - Pre-Disbursal Voice Verification header.
  - Large language cards (Malayalam, English, Hindi, Tamil).
  - Mandatory audio-recording consent toggle.
- **Screen 2: Spoken KFS Summary**
  - Automated read-aloud of 4 core figures:
    - Total Loan Amount: **₹50,000**
    - Processing Fee: **₹3,000** (Deducted upfront)
    - Cash in Bank: **₹47,000** (Net Disbursed)
    - Monthly EMI: **₹4,600** (12 Months)
  - Interactive tap-to-speak on individual cards + replay button with audio wave & live captions.
- **Screen 3: Voice Q&A & "What-If" Calculator**
  - Large microphone button (Hold-to-speak / Tap-to-speak).
  - Clickable sample question chips for silent testing:
    - *"What if my EMI is 3 days late?"* $\to$ $3 \times ₹150 = ₹450$ (spoken in Malayalam as നാനൂറ്റമ്പത് രൂപ).
    - *"What if I am 5 days late?"* $\to$ $5 \times ₹150 = ₹750$.
    - *"Can I close loan early? Any fee?"* $\to$ Foreclosure charge: ₹0 (പൂജ്യം രൂപ).
    - *"What is cooling-off period?"* $\to$ 3 calendar days (മൂന്ന് ദിവസം).
    - *"Can you waive my interest rate?"* $\to$ Escalation to Human Loan Officer.
- **Screen 4: Non-Blocking 2-Question Scenario Check**
  - Q1: *"How much actual cash will reach your bank account today?"* (₹47,000).
  - Q2: *"If your monthly EMI is 3 days late, how much extra fee applies?"* (₹450).
  - Answer via voice or tap. Replays explanation on first miss; sets `agent_escalation: true` and continues on second miss.
- **Screen 5: Acknowledgement Record**
  - Formal audit record with `session_id`, `language_used`, `terms_covered`, `user_transcript`, `replays_triggered`, `agent_flagged`, `consent_timestamp`, and `disbursal_status: "PROCEED_TO_ESIGN"`.
  - Copy / Download JSON button and simulated digital e-Sign transition.

---

## 🐳 Docker Setup & Local Execution

> [!NOTE]
> **Zero Configuration**: **0 API keys or `.env` files are needed** to run `docker compose up --build` at `http://localhost:8080`.

### 1. Run with Docker Compose (Recommended)

```bash
# Navigate to the project directory
cd C:\Users\FUJITSU\.gemini\antigravity\scratch\kfs-vaani

# Build and start container in detached mode
docker compose up --build -d

# Open in any browser:
# http://localhost:8080
```

To stop the container:
```bash
docker compose down
```

### 2. Standalone Local Web Server (Alternative)

```bash
cd C:\Users\FUJITSU\.gemini\antigravity\scratch\kfs-vaani
python -m http.server 8088
# Open http://localhost:8088
```

---

## 📂 File Structure

```
kfs-vaani/
├── Dockerfile                 # Lightweight Nginx Alpine container definition
├── docker-compose.yml         # Container service configuration mapping 8080:80
├── .env.example               # Example port configuration (PORT=8080)
├── index.html                 # Semantic mobile-first HTML shell & inspector drawer
├── styles.css                 # High-contrast CSS, 48px+ touch targets, mobile viewport
├── kfs-data.js                # Immutable verified lender KFS JSON & math functions
├── translations.js            # Malayalam, English, Hindi, Tamil strings & TTS scripts
├── audio-engine.js            # Web Speech API TTS, captions sync & Malayalam audio fallback
├── speech-recognition.js      # Web Speech API Voice input & fallback handling
├── qa-engine.js               # Deterministic rule-based intent router (Zero LLM)
├── app.js                     # State machine, screen navigation & audit logger
└── README.md                  # System documentation & compliance specifications
```
