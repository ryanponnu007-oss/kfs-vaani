/**
 * KFS Vaani - Main Application Logic & State Machine
 * Implements Screens 1 to 5, strict deterministic guardrails,
 * optional 24x7 fact-fenced hybrid AI fallback, Screen 4 voice teach-back,
 * Screen 5 hard consent/hold gate + SHA-256 integrity verification,
 * and Judge / Lender Inspector multi-loan switcher.
 */

(function(root) {
  'use strict';

  const kfsLib = (typeof require === 'function' && typeof window === 'undefined')
    ? require('./kfs-data.js')
    : root;

  function activeKfs() {
    return typeof kfsLib.getActiveKFS === 'function'
      ? kfsLib.getActiveKFS()
      : kfsLib.LENDER_KFS_DATA;
  }

  function fmtRupees(val) {
    return typeof kfsLib.formatRupees === 'function'
      ? kfsLib.formatRupees(val)
      : '₹' + Number(val || 0).toLocaleString('en-IN');
  }

  // Application State
  const state = {
    currentScreen: 1,
    selectedLang: 'ml', // Default priority: Malayalam
    consentGiven: false,
    consentTimestamp: null,
    sessionId: generateSessionId(),
    replaysTriggered: 0,
    qaInteractions: [],
    qaThread: [],
    scenarioState: createFreshScenarioState(),
    humanAgentNeeded: false,
    escalationReasons: [],
    auditLogs: [],
    inspectorTab: 'raw-kfs',
    isInspectorOpen: false,
    audioPlaying: false,
    liveCaptionText: '',
    agentMode: 'deterministic_only',
    backendAvailable: !(typeof window !== 'undefined' && window.location && (window.location.protocol === 'file:' || String(window.location.hostname || '').endsWith('github.io'))),
    healthChecked: false,
    lastAuditSaveStatus: null,
    customKfsError: null,
    coercionReported: false,
    coercionConfirmed: false,
    summaryTeachBack: null,
    summaryTeachBackAttempts: 0,
    kfsScanStatus: null
  };

  function isStaticHostingMode() {
    if (typeof window === 'undefined' || !window.location) return false;
    const proto = window.location.protocol || '';
    const host = String(window.location.hostname || '').toLowerCase();
    if (proto === 'file:' || host.endsWith('github.io')) return true;
    return state.healthChecked && !state.backendAvailable;
  }

  function createFreshScenarioState() {
    return {
      currentQuestion: 1,
      q1: { attempts: 0, passed: false, selectedAnswer: null, spokenTranscript: null, parsedAmount: null },
      q2: { attempts: 0, passed: false, selectedAnswer: null, spokenTranscript: null, parsedAmount: null }
    };
  }

  function generateSessionId() {
    const rand = Math.floor(1000 + Math.random() * 9000);
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `KFS-VNI-${dateStr}-${rand}`;
  }

  function computeDisbursalStatus(humanAgentNeeded, scenarioState, customState) {
    const q1 = (scenarioState && scenarioState.q1) || {};
    const q2 = (scenarioState && scenarioState.q2) || {};
    const comprehensionFailedTwice =
      (q1.attempts >= 2 && !q1.passed) ||
      (q2.attempts >= 2 && !q2.passed);
    const coercionFlagged = Boolean(customState && customState.coercionReported === true);
    if (humanAgentNeeded === true || comprehensionFailedTwice || coercionFlagged) {
      return 'HOLD_FOR_HUMAN_AGENT';
    }
    return 'PROCEED_TO_ESIGN';
  }

  function clearCoercionFlag(customState) {
    const st = customState || state;
    st.coercionReported = false;
    st.coercionConfirmed = true;
    st.escalationReasons = (st.escalationReasons || []).filter(
      reason => reason !== 'COERCION_OR_BRIBE_REPORTED'
    );
    const hasRemainingReasons = st.escalationReasons.length > 0;
    const statusFromScenario = computeDisbursalStatus(false, st.scenarioState, st);
    st.humanAgentNeeded = hasRemainingReasons || statusFromScenario === 'HOLD_FOR_HUMAN_AGENT';
    return st;
  }

  async function uploadKfsDocument(file) {
    if (!file) return;
    if (typeof fetch !== 'function' || isStaticHostingMode()) {
      state.kfsScanStatus = 'KFS document scanning requires the live Express backend (https://kfs-vaani-production.up.railway.app).';
      renderScreen(state.currentScreen);
      return;
    }
    state.kfsScanStatus = `Scanning ${file.name} via RBI KFS parser...`;
    renderScreen(state.currentScreen);

    try {
      const form = new FormData();
      form.append('kfs_file', file);
      const res = await fetch('/api/parse-kfs', { method: 'POST', body: form });
      const data = await res.json();
      if (res.ok && data && data.ok && data.kfs) {
        state.kfsScanStatus = `Scanned ${file.name}: ${data.firewall ? `${data.firewall.pass_count}/${data.firewall.total_checks} RBI Firewall PASS` : 'Loaded cleanly'} (PII redacted).`;
        logInspectorEvent('KFS_DOCUMENT_SCANNED', 'GeminiVisionFirewall', {
          filename: file.name,
          pii_redacted: Boolean(data.pii_redacted),
          firewall_status: data.firewall ? data.firewall.overall_status : 'N/A'
        });
        switchActiveKfsProfile(data.kfs);
      } else {
        state.kfsScanStatus = (data && (data.message || data.error)) || 'Document scan unavailable in zero-key mode; use Inspector presets or JSON.';
        logInspectorEvent('KFS_SCAN_FALLBACK', 'ParseKfsEndpoint', {
          mode: data && data.mode,
          pii_redacted: Boolean(data && data.pii_redacted)
        });
        renderScreen(state.currentScreen);
        renderInspector();
      }
    } catch (err) {
      state.kfsScanStatus = `Upload failed: ${err.message}`;
      renderScreen(state.currentScreen);
    }
  }

  function logInspectorEvent(type, handler, details) {
    const logEntry = {
      timestamp: new Date().toLocaleTimeString('en-IN', { hour12: false }) + '.' + String(new Date().getMilliseconds()).padStart(3, '0'),
      type: type,
      handler: handler,
      details: details
    };
    state.auditLogs.unshift(logEntry);
    if (state.auditLogs.length > 50) state.auditLogs.pop();
    if (typeof document !== 'undefined') {
      renderInspector();
    }
  }
  if (typeof window !== 'undefined') {
    window.logInspectorEvent = logInspectorEvent;
  }

  function t() {
    const dict = (typeof window !== 'undefined' && window.TRANSLATIONS) || {};
    return dict[state.selectedLang] || dict.en || {};
  }

  // Probe optional /api/health to detect Hybrid AI vs Zero-Key Deterministic mode
  async function probeBackendHealth() {
    if (typeof fetch !== 'function' || (typeof window !== 'undefined' && window.location && (window.location.protocol === 'file:' || String(window.location.hostname || '').endsWith('github.io')))) {
      state.agentMode = 'deterministic_only';
      state.backendAvailable = false;
      state.healthChecked = true;
      renderScreen(state.currentScreen);
      return;
    }
    try {
      const res = await fetch('/api/health', { method: 'GET' });
      state.healthChecked = true;
      if (res.ok) {
        const data = await res.json();
        state.backendAvailable = true;
        state.agentMode = data.mode || 'deterministic_only';
        logInspectorEvent('BACKEND_HEALTH', 'ExpressServer', { mode: state.agentMode });
        updateAgentModePill();
      } else {
        state.backendAvailable = false;
        state.agentMode = 'deterministic_only';
        renderScreen(state.currentScreen);
      }
    } catch (_) {
      state.healthChecked = true;
      state.backendAvailable = false;
      state.agentMode = 'deterministic_only';
      renderScreen(state.currentScreen);
    }
  }

  function updateAgentModePill() {
    const pill = typeof document !== 'undefined' ? document.getElementById('agent-mode-pill') : null;
    if (!pill) return;
    if (state.agentMode === 'hybrid_ai') {
      pill.className = 'agent-mode-pill hybrid';
      pill.innerHTML = '<i class="fa-solid fa-robot"></i> 24×7 Hybrid AI Agent (Fact-Fenced)';
    } else {
      pill.className = 'agent-mode-pill';
      pill.innerHTML = '<i class="fa-solid fa-shield-halved"></i> Deterministic Rule Mode (0 API Keys)';
    }
  }

  // Initialize App
  function initApp() {
    AudioEngine.init();
    VoiceInputEngine.init();

    AudioEngine.setCaptionCallback(function(text, isSpeaking, statusMessage) {
      state.audioPlaying = isSpeaking;
      state.liveCaptionText = text;
      updateLiveCaptionUI(text, isSpeaking, statusMessage);
    });

    const kfs = activeKfs();
    logInspectorEvent('SYSTEM_INIT', 'CoreBootstrap', {
      verified_kfs_loan_id: kfs.loan_id,
      net_disbursed: kfs.net_disbursed,
      session_id: state.sessionId,
      default_lang: state.selectedLang
    });

    bindGlobalEvents();
    renderScreen(1);
    renderInspector();
    probeBackendHealth();
  }

  // Bind Global UI Events
  function bindGlobalEvents() {
    const toggleBtn = document.getElementById('toggle-inspector-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        state.isInspectorOpen = !state.isInspectorOpen;
        const drawer = document.getElementById('inspector-drawer');
        if (drawer) drawer.classList.toggle('open', state.isInspectorOpen);
      });
    }

    document.querySelectorAll('.inspector-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.inspector-tab-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.inspectorTab = btn.getAttribute('data-tab');
        renderInspector();
      });
    });

    document.querySelectorAll('.jump-screen-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = parseInt(btn.getAttribute('data-screen'), 10);
        if (target === 1 || state.consentGiven || confirm('Jump to Screen ' + target + ' (Bypassing consent check for judge evaluation)?')) {
          if (!state.consentGiven) {
            state.consentGiven = true;
            state.consentTimestamp = new Date().toISOString();
          }
          logInspectorEvent('DEBUG_JUMP', 'JudgeControl', { targetScreen: target });
          goToScreen(target);
        }
      });
    });

    const muteCheckbox = document.getElementById('global-mute-toggle');
    if (muteCheckbox) {
      muteCheckbox.addEventListener('change', (e) => {
        AudioEngine.setMuted(e.target.checked);
        logInspectorEvent('AUDIO_SETTING', 'AudioEngine', { muted: e.target.checked });
      });
    }
  }

  function updateLiveCaptionUI(text, isSpeaking, statusMessage) {
    const captionEl = document.getElementById('live-caption-text');
    const waveEl = document.getElementById('live-audio-wave');
    const badgeEl = document.getElementById('audio-status-badge');

    if (captionEl) {
      captionEl.textContent = text || (isSpeaking ? t().s2_audio_playing : t().s2_audio_ended);
    }
    if (waveEl) {
      waveEl.classList.toggle('active', isSpeaking);
    }
    if (badgeEl) {
      if (statusMessage) {
        badgeEl.textContent = statusMessage;
      } else {
        badgeEl.textContent = isSpeaking ? (t().s2_audio_playing || 'Speaking...') : (t().s2_audio_ended || 'Ready');
      }
      badgeEl.className = 'status-pill ' + (isSpeaking ? 'active' : 'idle');
    }
  }

  function renderSecureContextBanner() {
    if (typeof window === 'undefined' || window.isSecureContext !== false) return '';
    return `
      <div class="secure-context-banner" id="secure-context-banner">
        <i class="fa-solid fa-lock-open"></i>
        <div>
          <strong>LAN HTTP Mode Detected (Insecure Context):</strong> Mobile browser microphones require <code>https://</code> or <code>http://localhost</code>. Audio playback, typed input, and sample question chips work normally.
        </div>
      </div>
    `;
  }

  async function copyTextToClipboard(text) {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    if (typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) return true;
      } catch (_) {}
    }
    return false;
  }

  function goToScreen(screenNumber) {
    AudioEngine.stop();
    VoiceInputEngine.stop();
    state.currentScreen = screenNumber;
    updateGlobalHeader(screenNumber);
    renderScreen(screenNumber);
    renderInspector();
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function renderScreen(screenNumber) {
    const container = document.getElementById('screen-container');
    if (!container) return;

    updateGlobalHeader(screenNumber);

    switch (screenNumber) {
      case 1:
        renderScreen1(container);
        break;
      case 2:
        renderScreen2(container);
        break;
      case 3:
        renderScreen3(container);
        break;
      case 4:
        renderScreen4(container);
        break;
      case 5:
        renderScreen5(container);
        break;
      default:
        renderScreen1(container);
    }
  }

  function updateGlobalHeader(activeScreen) {
    const cur = t();
    const screenNum = activeScreen || state.currentScreen || 1;

    const screenBadge = document.getElementById('header-screen-badge');
    if (screenBadge) {
      screenBadge.textContent = `${cur.screen_badge} ${screenNum}/5`;
    }

    const brandTitle = document.querySelector('.brand-title');
    const brandSub = document.querySelector('.brand-sub');
    if (brandTitle) brandTitle.textContent = cur.app_title;
    if (brandSub) brandSub.textContent = cur.app_subtitle;

    const stepNames = cur.flow_step_names || ['Consent', 'KFS Summary', 'Voice Q&A', 'Scenario', 'Record'];
    const steps = document.querySelectorAll('.flow-step');
    steps.forEach((step, idx) => {
      const stepNum = idx + 1;
      step.classList.remove('active', 'completed');
      if (stepNum === screenNum) {
        step.classList.add('active');
      } else if (stepNum < screenNum) {
        step.classList.add('completed');
      }
      const nameEl = step.querySelector('.flow-step-name');
      if (nameEl && stepNames[idx]) {
        nameEl.textContent = stepNames[idx];
      }
    });

    if (cur.font_family) {
      document.body.style.fontFamily = cur.font_family;
    }
  }

  // ==========================================
  // SCREEN 1: Language & Consent
  // ==========================================
  function renderScreen1(container) {
    const cur = t();
    const kfs = activeKfs();
    container.innerHTML = `
      <div class="screen-card fade-in">
        <div class="kfs-badge-row">
          <span class="badge badge-primary"><i class="fa-solid fa-shield-check"></i> ${cur.rbi_compliant_badge || 'RBI Digital Lending Compliant'}</span>
          <span class="badge badge-warning"><i class="fa-solid fa-flask"></i> ${cur.sample_data_badge || 'Sample Demo Data'}</span>
        </div>

        ${renderSecureContextBanner()}
        ${isStaticHostingMode() ? `
          <div class="static-demo-banner" id="static-hosting-banner">
            <div><i class="fa-solid fa-cloud-arrow-up"></i> <strong>Static Browser Mode:</strong> Running deterministic offline voice/text verification.</div>
            <div>For server TTS (Malayalam/Tamil), KFS Paper Scan, &amp; QR Receipts, open the live server: <a href="https://kfs-vaani-production.up.railway.app" target="_blank" rel="noopener">kfs-vaani-production.up.railway.app</a></div>
          </div>
        ` : ''}

        <h1 class="screen-title">${cur.s1_title}</h1>
        <p class="screen-subtitle">${cur.s1_subtitle}</p>

        <div class="info-banner notice-banner">
          <i class="fa-solid fa-language"></i>
          <div>
            <strong>${cur.translation_notice}</strong>
            <p class="text-xs text-muted">${cur.kfs_figures_rule || 'All numerical figures strictly derived from verified lender KFS JSON.'}</p>
          </div>
        </div>

        <!-- Language Selector -->
        <div class="language-selection-box">
          <label class="section-label"><i class="fa-solid fa-globe"></i> ${cur.s1_select_language}</label>
          <div class="lang-grid">
            <button type="button" class="lang-card ${state.selectedLang === 'ml' ? 'selected' : ''}" data-lang="ml">
              <span class="lang-native">മലയാളം</span>
              <span class="lang-sub">Malayalam (Priority)</span>
              <span class="check-icon"><i class="fa-solid fa-circle-check"></i></span>
            </button>
            <button type="button" class="lang-card ${state.selectedLang === 'en' ? 'selected' : ''}" data-lang="en">
              <span class="lang-native">English</span>
              <span class="lang-sub">English (Standard)</span>
              <span class="check-icon"><i class="fa-solid fa-circle-check"></i></span>
            </button>
            <button type="button" class="lang-card ${state.selectedLang === 'hi' ? 'selected' : ''}" data-lang="hi">
              <span class="lang-native">हिन्दी</span>
              <span class="lang-sub">Hindi</span>
              <span class="check-icon"><i class="fa-solid fa-circle-check"></i></span>
            </button>
            <button type="button" class="lang-card ${state.selectedLang === 'ta' ? 'selected' : ''}" data-lang="ta">
              <span class="lang-native">தமிழ்</span>
              <span class="lang-sub">Tamil</span>
              <span class="check-icon"><i class="fa-solid fa-circle-check"></i></span>
            </button>
          </div>
        </div>

        <!-- Borrower & Lender Snapshot Card -->
        <div class="borrower-preview-card">
          <div class="borrower-header">
            <div>
              <div class="text-xs text-muted">${cur.borrower_label || 'BORROWER'}</div>
              <div class="font-bold">${kfs.borrower_name}</div>
            </div>
            <div class="text-right">
              <div class="text-xs text-muted">${cur.loan_ref_label || 'LOAN REF'}</div>
              <div class="font-mono text-sm">${kfs.loan_id}</div>
            </div>
          </div>
          <div class="borrower-footer">
            <span><i class="fa-solid fa-building-columns"></i> ${kfs.lender_name} · ${fmtRupees(kfs.loan_amount)}</span>
          </div>
        </div>

        <!-- Audio Recording Consent Toggle (MANDATORY) -->
        <div class="consent-box ${state.consentGiven ? 'consented' : ''}">
          <div class="consent-header">
            <i class="fa-solid fa-microphone-lines text-primary"></i>
            <div>
              <div class="font-bold">${cur.s1_consent_box_title}</div>
              <div class="text-xs text-muted">${cur.s1_consent_mandatory}</div>
            </div>
          </div>
          <p class="consent-text">${cur.s1_consent_text}</p>
          <button type="button" id="s1-listen-consent-btn" class="btn btn-outline btn-xs" style="margin-bottom:8px;">
            <i class="fa-solid fa-volume-high"></i>
            <span>${cur.s1_consent_listen_btn || 'Listen to Consent'}</span>
          </button>
          <label class="toggle-control">
            <input type="checkbox" id="consent-checkbox" ${state.consentGiven ? 'checked' : ''}>
            <span class="toggle-slider"></span>
            <span class="toggle-label font-bold">${cur.consent_toggle_label || 'I Agree & Give Audio Consent'}</span>
          </label>
        </div>

        <!-- Concise RBI Rights & Contingency Disclaimer -->
        <details open class="rbi-rights-card" id="s1-rbi-rights-card">
          <summary class="rbi-rights-summary">
            <span><i class="fa-solid fa-scale-balanced text-primary"></i> ${cur.s1_rights_title || 'Key RBI Protections &amp; Contingency Rules'}</span>
            <i class="fa-solid fa-chevron-down text-xs text-muted"></i>
          </summary>
          <ul class="rbi-rights-list">
            <li>${cur.s1_rights_missed_html || '<strong>Missed EMIs:</strong> Only KFS-disclosed, non-compounded penal charges (<code>RBI/2023-24/53</code>) apply; defaults report to CIBIL/CICs. Harassment or calls outside RBI hours (<strong>MFI 9 AM–6 PM / General 8 AM–7 PM</strong>) are strictly banned.'}</li>
            <li>${cur.s1_rights_demise_html || '<strong>Borrower Demise:</strong> Loans are not auto-waived; dues settle via optional Credit Life Insurance (if opted), co-borrower/guarantor, or estate/collateral only (never harassing uninvolved relatives). For settled secured loans, original property docs must be returned within <strong>30 days</strong> (gold/silver within <strong>7 working days</strong>), else <strong>₹5,000/day</strong> compensation applies.'}</li>
            <li>${cur.s1_rights_dispute_html || '<strong>Disputes:</strong> Check your formal KFS/sanction letter; contact the GRO or escalate after 30 days to <strong>RBI Ombudsman (<code>14448</code> / <code>cms.rbi.org.in</code>)</strong>.'}</li>
          </ul>
        </details>

        <!-- Action Button -->
        <button type="button" id="start-btn" class="btn btn-primary btn-block btn-lg" ${state.consentGiven ? '' : 'disabled'}>
          <span>${cur.s1_start_button}</span>
          <i class="fa-solid fa-arrow-right"></i>
        </button>

        <p class="micro-text text-center text-muted">
          ${cur.companion_notice || 'KFS Vaani is an explanatory companion. Final legal consent occurs on the formal e-Sign document.'}
        </p>
      </div>
    `;

    container.querySelectorAll('.lang-card').forEach(card => {
      card.addEventListener('click', () => {
        if (typeof AudioEngine.unlock === 'function') AudioEngine.unlock();
        const chosen = card.getAttribute('data-lang');
        state.selectedLang = chosen;
        AudioEngine.playTone('click');
        logInspectorEvent('LANGUAGE_CHANGE', 'UserSelection', { language: chosen });
        updateGlobalHeader(1);
        renderScreen1(container);
      });
    });

    const s1ListenConsentBtn = container.querySelector('#s1-listen-consent-btn');
    if (s1ListenConsentBtn) {
      s1ListenConsentBtn.addEventListener('click', () => {
        if (typeof AudioEngine.unlock === 'function') AudioEngine.unlock();
        logInspectorEvent('CONSENT_READOUT_TTS', 'AudioEngine', { lang: cur.lang_code });
        AudioEngine.speak(cur.s1_consent_text, cur.lang_code);
      });
    }

    const consentCheck = container.querySelector('#consent-checkbox');
    const startBtn = container.querySelector('#start-btn');
    if (consentCheck) {
      consentCheck.addEventListener('change', (e) => {
        if (typeof AudioEngine.unlock === 'function') AudioEngine.unlock();
        state.consentGiven = e.target.checked;
        state.consentTimestamp = state.consentGiven ? new Date().toISOString() : null;
        if (startBtn) startBtn.disabled = !state.consentGiven;
        const box = container.querySelector('.consent-box');
        if (box) box.classList.toggle('consented', state.consentGiven);

        AudioEngine.playTone(state.consentGiven ? 'success' : 'alert');
        logInspectorEvent('CONSENT_TOGGLE', 'ConsentHandler', {
          consentGiven: state.consentGiven,
          timestamp: state.consentTimestamp
        });
      });
    }

    if (startBtn) {
      startBtn.addEventListener('click', () => {
        if (!state.consentGiven) return;
        if (typeof AudioEngine.unlock === 'function') AudioEngine.unlock();
        AudioEngine.playTone('start');
        logInspectorEvent('FLOW_TRANSITION', 'ScreenRouter', { from: 1, to: 2 });
        goToScreen(2);
      });
    }
  }

  // Dynamic Screen 2 strings preserving exact Radhika ₹50k spoken translations
  function getDynamicScreen2Content(cur, kfs) {
    const isDefaultLoan = kfs.loan_id === 'KFS-2026-9921' && kfs.loan_amount === 50000;
    if (isDefaultLoan) {
      return {
        summaryTts: cur.s2_tts_script,
        emiSub: `${cur.s2_card_emi_sub} (${kfs.tenure_months} Mo)`,
        loanTts: cur.card_loan_tts || cur.s2_card_loan_amount_label,
        feeTts: cur.card_fee_tts || cur.s2_card_fee_label,
        netTts: cur.card_net_tts || cur.s2_card_net_label,
        emiTts: cur.card_emi_tts || cur.s2_card_emi_label,
        lateTts: cur.card_late_tts,
        coolingTts: cur.card_cooling_tts,
        foreclosureTts: cur.card_foreclosure_tts
      };
    }

    const lang = state.selectedLang;
    if (lang === 'ml') {
      return {
        summaryTts: `നമസ്കാരം ${kfs.borrower_name}. നിങ്ങളുടെ ${kfs.loan_amount} രൂപ വായ്പയിൽ, ${kfs.processing_fee} രൂപ പ്രോസസ്സിംഗ് ഫീസായി കുറച്ച്, ${kfs.net_disbursed} രൂപ നിങ്ങളുടെ ബാങ്ക് അക്കൗണ്ടിൽ എത്തും. പ്രതിമാസ തവണ ${kfs.monthly_emi} രൂപയാണ്, ${kfs.tenure_months} മാസത്തേക്ക്.`,
        emiSub: `${kfs.tenure_months} മാസത്തേക്ക്`,
        loanTts: `മൊത്തം വായ്പാ തുക ${kfs.loan_amount} രൂപയാണ്.`,
        feeTts: `പ്രോസസ്സിംഗ് ഫീസ് ${kfs.processing_fee} രൂപയാണ്.`,
        netTts: `ബാങ്കിൽ എത്തുന്ന തുക ${kfs.net_disbursed} രൂപയാണ്.`,
        emiTts: `പ്രതിമാസ തവണ ${kfs.monthly_emi} രൂപയാണ്, ${kfs.tenure_months} മാസത്തേക്ക്.`,
        lateTts: `തവണ വൈകിയാൽ ദിവസേന ${kfs.late_fee_per_day} രൂപ അധിക ഫീസ്.`,
        coolingTts: `കൂളിംഗ് ഓഫ് കാലാവധി ${kfs.cooling_off_days} ദിവസമാണ്.`,
        foreclosureTts: `മുൻകൂട്ടി അടച്ചുതീർക്കൽ ചാർജ് ${kfs.foreclosure_charge} രൂപയാണ്.`
      };
    }
    if (lang === 'hi') {
      return {
        summaryTts: `नमस्ते ${kfs.borrower_name} जी। आपके ${kfs.loan_amount} रुपये के लोन में ${kfs.processing_fee} रुपये फीस काटकर ${kfs.net_disbursed} रुपये आपके बैंक खाते में आएंगे। मासिक किस्त ${kfs.monthly_emi} रुपये है, ${kfs.tenure_months} महीने के लिए।`,
        emiSub: `${kfs.tenure_months} महीनों तक देय`,
        loanTts: `कुल लोन राशि ${kfs.loan_amount} रुपये है।`,
        feeTts: `प्रोसेसिंग फीस ${kfs.processing_fee} रुपये है।`,
        netTts: `बैंक खाते में आने वाली राशि ${kfs.net_disbursed} रुपये है।`,
        emiTts: `मासिक किस्त ${kfs.monthly_emi} रुपये है, ${kfs.tenure_months} महीने के लिए।`,
        lateTts: `लेट होने पर प्रतिदिन ${kfs.late_fee_per_day} रुपये शुल्क लगेगा।`,
        coolingTts: `कूलिंग-ऑफ अवधि ${kfs.cooling_off_days} दिन है।`,
        foreclosureTts: `फोरक्लोजर शुल्क ${kfs.foreclosure_charge} रुपये है।`
      };
    }
    if (lang === 'ta') {
      return {
        summaryTts: `வணக்கம் ${kfs.borrower_name}. உங்கள் ${kfs.loan_amount} ரூபாய் கடனில், ${kfs.processing_fee} ரூபாய் கட்டணம் கழிக்கப்பட்டு, ${kfs.net_disbursed} ரூபாய் உங்கள் வங்கிக் கணக்கில் சேரும். மாதத் தவணை ${kfs.monthly_emi} ரூபாய், ${kfs.tenure_months} மாதங்களுக்கு.`,
        emiSub: `${kfs.tenure_months} மாதங்களுக்கு`,
        loanTts: `மொத்த கடன் தொகை ${kfs.loan_amount} ரூபாய் ஆகும்.`,
        feeTts: `செயலாக்கக் கட்டணம் ${kfs.processing_fee} ரூபாய்.`,
        netTts: `வங்கிக் கணக்கில் சேரும் தொகை ${kfs.net_disbursed} ரூபாய்.`,
        emiTts: `மாதத் தவணை ${kfs.monthly_emi} ரூபாய், ${kfs.tenure_months} மாதங்களுக்கு.`,
        lateTts: `தாமதமானால் நாள் ஒன்றுக்கு ${kfs.late_fee_per_day} ரூபாய் அபராதம்.`,
        coolingTts: `கூலிங்-ஆஃப் அவகாசம் ${kfs.cooling_off_days} நாட்கள்.`,
        foreclosureTts: `முன்கூட்டியே கடனை அடைக்க கட்டணம் ${kfs.foreclosure_charge} ரூபாய்.`
      };
    }
    return {
      summaryTts: `Welcome ${kfs.borrower_name}. Your approved loan amount is ${kfs.loan_amount} rupees. With a processing fee of ${kfs.processing_fee} rupees, the net cash disbursed to your bank account is ${kfs.net_disbursed} rupees. Your monthly EMI is ${kfs.monthly_emi} rupees for ${kfs.tenure_months} months.`,
      emiSub: `Payable monthly (${kfs.tenure_months} Mo)`,
      loanTts: `Total approved loan amount is ${kfs.loan_amount} rupees.`,
      feeTts: `Processing fee is ${kfs.processing_fee} rupees, deducted upfront.`,
      netTts: `Actual net cash deposited to your bank account is ${kfs.net_disbursed} rupees.`,
      emiTts: `Monthly EMI is ${kfs.monthly_emi} rupees for ${kfs.tenure_months} months.`,
      lateTts: `Late fee is ${kfs.late_fee_per_day} rupees per day of delay.`,
      coolingTts: `Cooling-off period is ${kfs.cooling_off_days} days.`,
      foreclosureTts: `Prepayment or foreclosure charge is ${kfs.foreclosure_charge} rupees.`
    };
  }

  // ==========================================
  // SCREEN 2: Spoken KFS Summary
  // ==========================================
  function renderScreen2(container) {
    const cur = t();
    const kfs = activeKfs();
    const s2Content = getDynamicScreen2Content(cur, kfs);
    const summary = typeof kfsLib.calculateLoanSummary === 'function' ? kfsLib.calculateLoanSummary(kfs) : null;

    container.innerHTML = `
      <div class="screen-card fade-in">
        <div class="screen-header-row">
          <div>
            <h1 class="screen-title">${cur.s2_title}</h1>
            <p class="screen-subtitle">${cur.s2_subtitle}</p>
          </div>
          <button type="button" id="replay-s2-btn" class="btn btn-outline btn-sm">
            <i class="fa-solid fa-rotate-right"></i>
            <span>${cur.replay_btn}</span>
          </button>
        </div>

        <!-- Live Voice Captions & Visual Wave -->
        <div class="audio-feedback-card">
          <div class="audio-status-row">
            <span id="audio-status-badge" class="status-pill active">${cur.s2_audio_playing}</span>
            <div id="live-audio-wave" class="audio-wave-bars active">
              <span></span><span></span><span></span><span></span><span></span>
            </div>
          </div>
          <div id="live-caption-text" class="live-captions">
            ${s2Content.summaryTts}
          </div>
        </div>

        <!-- 4 BOLD HIGH-CONTRAST CARDS (MANDATED) -->
        <div class="kfs-core-grid">
          <div class="kfs-num-card kfs-card-primary" id="kfs-card-loan">
            <div class="kfs-card-icon"><i class="fa-solid fa-sack-dollar"></i></div>
            <div class="kfs-card-label">${cur.s2_card_loan_amount_label}</div>
            <div class="kfs-card-value">${fmtRupees(kfs.loan_amount)}</div>
            <div class="kfs-card-sub">${cur.s2_card_loan_amount_sub}</div>
          </div>

          <div class="kfs-num-card kfs-card-warning" id="kfs-card-fee">
            <div class="kfs-card-icon"><i class="fa-solid fa-receipt"></i></div>
            <div class="kfs-card-label">${cur.s2_card_fee_label}</div>
            <div class="kfs-card-value text-warning">${fmtRupees(kfs.processing_fee)}</div>
            <div class="kfs-card-sub">${cur.s2_card_fee_sub}</div>
          </div>

          <div class="kfs-num-card kfs-card-success kfs-card-featured" id="kfs-card-net">
            <div class="featured-tag"><i class="fa-solid fa-arrow-down-to-line"></i> ${cur.in_hand_cash_tag || 'IN-HAND CASH'}</div>
            <div class="kfs-card-icon"><i class="fa-solid fa-building-columns"></i></div>
            <div class="kfs-card-label">${cur.s2_card_net_label}</div>
            <div class="kfs-card-value text-success">${fmtRupees(kfs.net_disbursed)}</div>
            <div class="kfs-card-sub">${cur.s2_card_net_sub}</div>
          </div>

          <div class="kfs-num-card kfs-card-info" id="kfs-card-emi">
            <div class="kfs-card-icon"><i class="fa-solid fa-calendar-check"></i></div>
            <div class="kfs-card-label">${cur.s2_card_emi_label}</div>
            <div class="kfs-card-value text-info">${fmtRupees(kfs.monthly_emi)}</div>
            <div class="kfs-card-sub">${s2Content.emiSub}</div>
          </div>
        </div>

        <!-- Supplementary Guardrail Terms Bar -->
        <div class="supplementary-terms-row">
          <div class="term-pill">
            <span class="term-label">${cur.term_late_fee_label || 'Late Fee:'}</span>
            <span class="term-val">${fmtRupees(kfs.late_fee_per_day)}${cur.term_per_day || '/day'}</span>
          </div>
          <div class="term-pill">
            <span class="term-label">${cur.term_cooling_off_label || 'Cooling-Off:'}</span>
            <span class="term-val">${kfs.cooling_off_days} ${cur.term_days_unit || 'Days'}</span>
          </div>
          <div class="term-pill">
            <span class="term-label">${cur.term_foreclosure_label || 'Foreclosure:'}</span>
            <span class="term-val">${fmtRupees(kfs.foreclosure_charge)} (${kfs.foreclosure_charge === 0 ? (cur.term_zero_tag || 'Zero') : (cur.term_fee_tag || 'Fee')})</span>
          </div>
        </div>

        ${summary ? `
          <div id="apr-transparency-card" class="apr-transparency-strip ${summary.apr_mismatch_warning ? 'mismatch' : ''}">
            <div class="apr-strip-top">
              <div class="apr-strip-metrics">
                <span><strong>${cur.apr_nominal_label || 'Nominal:'}</strong> ${escapeHtml(kfs.annual_percentage_rate)}</span>
                <span><strong>${cur.apr_effective_label || 'True RBI APR (IRR):'}</strong> ${escapeHtml(summary.effective_apr_formatted)}</span>
                <span><strong>${cur.apr_validity_label || 'Validity:'}</strong> ${kfs.kfs_validity_working_days || 3} ${cur.apr_working_days_unit || 'Working Days'}</span>
              </div>
              <button type="button" id="apr-speak-btn" class="btn-voice-replay" aria-label="${escapeHtml(cur.apr_speak_aria || 'Listen to APR details')}" title="${escapeHtml(cur.apr_speak_aria || 'Listen to APR details')}">
                <i class="fa-solid fa-volume-high"></i>
              </button>
            </div>
            ${summary.apr_mismatch_warning ? `
              <div class="apr-strip-warn">
                <i class="fa-solid fa-triangle-exclamation"></i>
                <span><strong>${cur.apr_mismatch_title || 'APR Mismatch Warning:'}</strong> ${escapeHtml(fillScenarioTemplate(
                  cur.apr_mismatch_msg_tpl || 'Printed APR ({printed}) is lower than true all-inclusive RBI IRR APR ({effective}) due to {fee} upfront fee.',
                  { printed: kfs.annual_percentage_rate, effective: summary.effective_apr_formatted, fee: fmtRupees(kfs.processing_fee) }
                ))}</span>
              </div>
            ` : ''}
            ${summary.broken_period_interest ? `
              <div class="text-xs text-muted" style="margin-top:4px; line-height:1.4;">
                <strong>${cur.apr_interest_type_label || 'Interest Type:'}</strong> ${escapeHtml(cur.apr_fixed_label || String(kfs.interest_type || 'fixed').toUpperCase())} (${escapeHtml(cur['apr_freq_' + String(kfs.repayment_frequency || 'monthly').toLowerCase()] || String(kfs.repayment_frequency || 'monthly'))})
                · ${escapeHtml(fillScenarioTemplate(
                  cur.apr_bpi_tpl || 'First Cycle / BPI: {total}d gap ({bpi} BPI days, ~{amt})',
                  {
                    total: summary.broken_period_interest.first_cycle_days,
                    bpi: summary.broken_period_interest.broken_period_days,
                    amt: fmtRupees(summary.broken_period_interest.broken_period_interest)
                  }
                ))}
              </div>
            ` : ''}
          </div>
          ${kfs.grievance_redressal_officer ? `
            <div id="gro-escalation-card" class="info-banner gro-escalation-card" style="background:#f8fafc; border-color:#cbd5e1; color:#1e293b; font-size:12px;">
              <div style="display:flex; align-items:flex-start; gap:8px; flex:1;">
                <i class="fa-solid fa-headset text-primary" style="margin-top:2px;"></i>
                <div>
                  <strong>${cur.gro_card_title || 'GRO &amp; 30-Day RB-IOS Escalation:'}</strong> ${escapeHtml(kfs.grievance_redressal_officer.name)} (${escapeHtml(kfs.grievance_redressal_officer.phone)}). ${cur.gro_card_esc_html || 'Unresolved after 30 days? Escalate to <strong>RBI Integrated Ombudsman (14448 / CMS)</strong>.'}
                </div>
              </div>
              <button type="button" id="gro-speak-btn" class="btn-voice-replay" aria-label="${escapeHtml(cur.gro_speak_aria || 'Listen to Grievance Redressal details')}" title="${escapeHtml(cur.gro_speak_aria || 'Listen to Grievance Redressal details')}">
                <i class="fa-solid fa-volume-high"></i>
              </button>
            </div>
          ` : ''}
          ${summary.foir ? `
            <div id="foir-strip" class="foir-burden-strip ${summary.foir.exceeds_50_percent ? 'alert' : ''}">
              <div class="foir-top-row">
                <span id="foir-status-label">
                  <i class="fa-solid ${summary.foir.exceeds_50_percent ? 'fa-triangle-exclamation' : 'fa-circle-check'}"></i>
                  <strong>${summary.foir.exceeds_50_percent ? (cur.foir_alert_title || '50% FOIR Debt-Burden Alert') : (cur.foir_ok_title || 'FOIR Debt-Burden Check')}:</strong>
                  ${escapeHtml(fillScenarioTemplate(cur.foir_of_income_tpl || '{pct} of income (RBI Cap: 50%)', { pct: summary.foir.foir_percent !== null ? `${summary.foir.foir_percent}%` : 'N/A' }))}
                </span>
                <div style="display:flex; align-items:center; gap:6px;">
                  <label class="foir-income-edit">
                    <span>${cur.foir_income_label || 'Monthly Income ₹'}</span>
                    <input type="number" id="foir-income-input" class="foir-income-input" min="1000" step="500" value="${summary.foir.declared_monthly_income}" aria-label="Declared monthly household income in rupees">
                  </label>
                  <button type="button" id="foir-speak-btn" class="btn-voice-replay" aria-label="${escapeHtml(cur.foir_speak_aria || 'Listen to FOIR debt-burden check')}" title="${escapeHtml(cur.foir_speak_aria || 'Listen to FOIR debt-burden check')}">
                    <i class="fa-solid fa-volume-high"></i>
                  </button>
                </div>
              </div>
              <div id="foir-alert-detail" class="text-xs">
                ${escapeHtml(fillScenarioTemplate(
                  summary.foir.exceeds_50_percent
                    ? (cur.foir_exceeds_tpl || 'Total monthly EMIs ({amt}/mo) equal {pct} of declared income — exceeding the 50% RBI FOIR limit.')
                    : (cur.foir_within_tpl || 'Total monthly EMIs ({amt}/mo) are within the 50% RBI household FOIR limit.'),
                  { amt: fmtRupees(summary.foir.total_monthly_obligations), pct: `${summary.foir.foir_percent}%` }
                ))}
              </div>
            </div>
          ` : ''}
        ` : ''}

        <!-- Navigation Buttons -->
        <div class="btn-row">
          <button type="button" id="s2-back-btn" class="btn btn-secondary">
            <i class="fa-solid fa-arrow-left"></i>
            <span>${cur.back_btn}</span>
          </button>
          <button type="button" id="s2-continue-btn" class="btn btn-primary btn-flex">
            <span>${cur.next_btn}</span>
            <i class="fa-solid fa-arrow-right"></i>
          </button>
        </div>
      </div>
    `;

    playKfsSummaryTTS(s2Content.summaryTts);

    const cardMappings = [
      { id: '#kfs-card-loan', name: 'loan_amount', tts: s2Content.loanTts },
      { id: '#kfs-card-fee', name: 'processing_fee', tts: s2Content.feeTts },
      { id: '#kfs-card-net', name: 'net_disbursed', tts: s2Content.netTts },
      { id: '#kfs-card-emi', name: 'monthly_emi', tts: s2Content.emiTts }
    ];
    cardMappings.forEach(item => {
      const el = container.querySelector(item.id);
      if (el) {
        el.style.cursor = 'pointer';
        el.title = 'Tap to speak';
        el.addEventListener('click', () => {
          logInspectorEvent('CARD_TAP_TTS', 'AudioEngine', { card: item.name });
          AudioEngine.speak(item.tts, cur.lang_code);
        });
      }
    });

    container.querySelectorAll('.term-pill').forEach((pill, idx) => {
      pill.style.cursor = 'pointer';
      pill.title = 'Tap to speak';
      pill.addEventListener('click', () => {
        if (idx === 0) {
          logInspectorEvent('CARD_TAP_TTS', 'AudioEngine', { card: 'late_fee' });
          AudioEngine.speak(s2Content.lateTts, cur.lang_code);
        } else if (idx === 1) {
          logInspectorEvent('CARD_TAP_TTS', 'AudioEngine', { card: 'cooling_off' });
          AudioEngine.speak(s2Content.coolingTts, cur.lang_code);
        } else if (idx === 2) {
          logInspectorEvent('CARD_TAP_TTS', 'AudioEngine', { card: 'foreclosure' });
          AudioEngine.speak(s2Content.foreclosureTts, cur.lang_code);
        }
      });
    });

    const replayBtn = container.querySelector('#replay-s2-btn');
    if (replayBtn) {
      replayBtn.addEventListener('click', () => {
        state.replaysTriggered++;
        logInspectorEvent('TTS_REPLAY', 'AudioEngine', { screen: 2, replaysTotal: state.replaysTriggered });
        playKfsSummaryTTS(s2Content.summaryTts);
      });
    }

    const aprCard = container.querySelector('#apr-transparency-card');
    const aprSpeakBtn = container.querySelector('#apr-speak-btn');
    if (summary && (aprCard || aprSpeakBtn)) {
      const speakApr = () => {
        if (typeof AudioEngine.unlock === 'function') AudioEngine.unlock();
        const isRadhikaDefault = kfs.loan_id === 'KFS-2026-9921' && summary.apr_mismatch_warning;
        const aprText = isRadhikaDefault && cur.apr_spoken_radhika_mismatch
          ? cur.apr_spoken_radhika_mismatch
          : fillScenarioTemplate(
              summary.apr_mismatch_warning
                ? (cur.apr_spoken_mismatch_tpl || 'Warning: Printed rate is {printed}, while true RBI APR is {effective}.')
                : (cur.apr_spoken_match_tpl || 'Printed annual percentage rate is {printed}, matching true RBI APR.'),
              {
                printed: kfs.annual_percentage_rate,
                effective: summary.effective_apr_formatted,
                fee: fmtRupees(kfs.processing_fee)
              }
            );
        logInspectorEvent('APR_SPEAK_TTS', 'AudioEngine', { lang: cur.lang_code, mismatch: summary.apr_mismatch_warning });
        AudioEngine.speak(aprText, cur.lang_code);
      };
      if (aprSpeakBtn) {
        aprSpeakBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          speakApr();
        });
      }
      if (aprCard) {
        aprCard.addEventListener('click', (e) => {
          if (e.target && e.target.closest && e.target.closest('button')) return;
          speakApr();
        });
      }
    }

    const groCard = container.querySelector('#gro-escalation-card');
    const groSpeakBtn = container.querySelector('#gro-speak-btn');
    if (kfs.grievance_redressal_officer && (groCard || groSpeakBtn)) {
      const speakGro = () => {
        if (typeof AudioEngine.unlock === 'function') AudioEngine.unlock();
        const groText = fillScenarioTemplate(
          cur.gro_spoken_tpl || 'Contact Grievance Officer {name} at {phone}. Unresolved after 30 days, call 14448.',
          {
            name: kfs.grievance_redressal_officer.name,
            phone: kfs.grievance_redressal_officer.phone
          }
        );
        logInspectorEvent('GRO_SPEAK_TTS', 'AudioEngine', { lang: cur.lang_code });
        AudioEngine.speak(groText, cur.lang_code);
      };
      if (groSpeakBtn) {
        groSpeakBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          speakGro();
        });
      }
      if (groCard) {
        groCard.addEventListener('click', (e) => {
          if (e.target && e.target.closest && e.target.closest('button')) return;
          speakGro();
        });
      }
    }

    const foirIncomeInput = container.querySelector('#foir-income-input');
    const foirStrip = container.querySelector('#foir-strip');
    const foirStatusLabel = container.querySelector('#foir-status-label');
    const foirAlertDetail = container.querySelector('#foir-alert-detail');
    const foirSpeakBtn = container.querySelector('#foir-speak-btn');
    if (foirStrip && summary && summary.foir) {
      const speakCurrentFoir = () => {
        if (typeof AudioEngine.unlock === 'function') AudioEngine.unlock();
        const liveIncome = foirIncomeInput ? Number(foirIncomeInput.value) : summary.foir.declared_monthly_income;
        const liveFoir = (typeof kfsLib.calculateFOIR === 'function' && Number.isFinite(liveIncome) && liveIncome > 0)
          ? kfsLib.calculateFOIR(kfs, liveIncome)
          : summary.foir;
        const foirSpeech = fillScenarioTemplate(
          liveFoir.exceeds_50_percent
            ? (cur.foir_spoken_exceeds_tpl || 'Alert: monthly EMIs equal {pct} percent of income, exceeding 50 percent RBI limit.')
            : (cur.foir_spoken_within_tpl || 'Monthly EMIs equal {pct} percent of income, within the 50 percent RBI limit.'),
          { pct: liveFoir.foir_percent !== null ? String(liveFoir.foir_percent) : '0' }
        );
        logInspectorEvent('FOIR_SPEAK_TTS', 'AudioEngine', { lang: cur.lang_code, foir: liveFoir.foir_percent });
        AudioEngine.speak(foirSpeech, cur.lang_code);
      };
      if (foirSpeakBtn) {
        foirSpeakBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          speakCurrentFoir();
        });
      }
      foirStrip.addEventListener('click', (e) => {
        if (e.target && e.target.closest && (e.target.closest('button') || e.target.closest('input') || e.target.closest('label'))) return;
        speakCurrentFoir();
      });
    }
    if (foirIncomeInput && foirStrip && typeof kfsLib.calculateFOIR === 'function') {
      foirIncomeInput.addEventListener('input', () => {
        const incomeVal = Number(foirIncomeInput.value);
        if (!Number.isFinite(incomeVal) || incomeVal <= 0) return;
        const foir = kfsLib.calculateFOIR(kfs, incomeVal);
        foirStrip.classList.toggle('alert', foir.exceeds_50_percent);
        if (foirStatusLabel) {
          foirStatusLabel.innerHTML = `
            <i class="fa-solid ${foir.exceeds_50_percent ? 'fa-triangle-exclamation' : 'fa-circle-check'}"></i>
            <strong>${foir.exceeds_50_percent ? (cur.foir_alert_title || '50% FOIR Debt-Burden Alert') : (cur.foir_ok_title || 'FOIR Debt-Burden Check')}:</strong>
            ${escapeHtml(fillScenarioTemplate(cur.foir_of_income_tpl || '{pct} of income (RBI Cap: 50%)', { pct: `${foir.foir_percent}%` }))}
          `;
        }
        if (foirAlertDetail) {
          foirAlertDetail.textContent = fillScenarioTemplate(
            foir.exceeds_50_percent
              ? (cur.foir_exceeds_tpl || 'Total monthly EMIs ({amt}/mo) equal {pct} of declared income — exceeding the 50% RBI FOIR limit.')
              : (cur.foir_within_tpl || 'Total monthly EMIs ({amt}/mo) are within the 50% RBI household FOIR limit.'),
            { amt: fmtRupees(foir.total_monthly_obligations), pct: `${foir.foir_percent}%` }
          );
        }
        logInspectorEvent('FOIR_CHECK', 'DebtBurdenCalculator', {
          declared_monthly_income: incomeVal,
          foir_percent: foir.foir_percent,
          exceeds_50_percent: foir.exceeds_50_percent
        });
      });
    }

    const backBtn = container.querySelector('#s2-back-btn');
    if (backBtn) backBtn.addEventListener('click', () => goToScreen(1));

    const continueBtn = container.querySelector('#s2-continue-btn');
    if (continueBtn) {
      continueBtn.addEventListener('click', () => {
        logInspectorEvent('FLOW_TRANSITION', 'ScreenRouter', { from: 2, to: 3 });
        goToScreen(3);
      });
    }
  }

  function playKfsSummaryTTS(textOverride) {
    const cur = t();
    const kfs = activeKfs();
    const scriptText = textOverride || getDynamicScreen2Content(cur, kfs).summaryTts;
    logInspectorEvent('TTS_EXECUTION', 'WebSpeechSynthesis', {
      text: scriptText,
      lang: cur.lang_code
    });
    AudioEngine.speak(scriptText, cur.lang_code);
  }

  // ==========================================
  // SCREEN 3: Voice Q&A & 24x7 Fact-Fenced Agent
  // ==========================================
  function renderScreen3(container) {
    const cur = t();
    container.innerHTML = `
      <div class="screen-card fade-in">
        <div class="screen-header-row">
          <div>
            <h1 class="screen-title">${cur.s3_title}</h1>
            <p class="screen-subtitle">${cur.s3_subtitle}</p>
          </div>
        </div>

        <div id="agent-mode-pill" class="agent-mode-pill">
          <i class="fa-solid fa-shield-halved"></i> Deterministic Rule Mode (0 API Keys)
        </div>

        ${renderSecureContextBanner()}

        <!-- Big Hold-to-Speak / Tap-to-Speak Mic Button + Editable Text Fallback -->
        <div class="voice-input-station">
          <button type="button" id="mic-speak-btn" class="mic-sphere-btn" aria-label="Tap to Speak" title="Tap to Speak">
            <div class="mic-pulse-ring"></div>
            <i class="fa-solid fa-microphone text-white"></i>
          </button>
          <div id="mic-status-text" class="mic-status-label">${cur.tap_to_speak}</div>
          <div id="live-user-transcript" class="user-live-transcript"></div>

          <!-- Editable text input + Send button for typing or fixing misheard speech -->
          <div class="qa-text-input-row">
            <input
              type="text"
              id="qa-text-input"
              class="qa-text-input"
              placeholder="Type or edit question (e.g. 5 days delay, APR, first EMI)..."
              aria-label="Ask or edit your loan question"
            />
            <button type="button" id="qa-send-btn" class="btn btn-primary btn-sm qa-send-btn">
              <i class="fa-solid fa-paper-plane"></i>
              <span>Send</span>
            </button>
          </div>
        </div>

        <!-- Sample Question Chips for Silent Demo Testing (Preserved) -->
        <div class="chips-section">
          <div class="chips-title"><i class="fa-solid fa-hand-pointer"></i> ${cur.s3_chips_title}</div>
          <div class="chips-wrap">
            <button type="button" class="qa-chip" data-query="${cur.s3_chip_late_3}">
              <i class="fa-solid fa-calculator"></i> ${cur.s3_chip_late_3}
            </button>
            <button type="button" class="qa-chip" data-query="${cur.s3_chip_late_5}">
              <i class="fa-solid fa-clock"></i> ${cur.s3_chip_late_5}
            </button>
            <button type="button" class="qa-chip" data-query="${cur.s3_chip_foreclosure}">
              <i class="fa-solid fa-lock-open"></i> ${cur.s3_chip_foreclosure}
            </button>
            <button type="button" class="qa-chip" data-query="${cur.s3_chip_cooling}">
              <i class="fa-solid fa-shield-halved"></i> ${cur.s3_chip_cooling}
            </button>
            <button type="button" class="qa-chip qa-chip-esc" data-query="${cur.s3_chip_out_of_scope}">
              <i class="fa-solid fa-triangle-exclamation"></i> ${cur.s3_chip_out_of_scope}
            </button>
          </div>
        </div>

        <!-- Multi-Turn 24x7 Agent Conversation Thread -->
        <div id="qa-response-area" class="qa-response-container"></div>

        <!-- Navigation Buttons -->
        <div class="btn-row">
          <button type="button" id="s3-back-btn" class="btn btn-secondary">
            <i class="fa-solid fa-arrow-left"></i>
            <span>${cur.back_btn}</span>
          </button>
          <button type="button" id="s3-continue-btn" class="btn btn-primary btn-flex">
            <span>${cur.s3_proceed_scenario_btn}</span>
            <i class="fa-solid fa-arrow-right"></i>
          </button>
        </div>
      </div>
    `;

    updateAgentModePill();
    renderQaThread();

    const micBtn = container.querySelector('#mic-speak-btn');
    const micStatus = container.querySelector('#mic-status-text');
    const transcriptEl = container.querySelector('#live-user-transcript');
    const textInput = container.querySelector('#qa-text-input');
    const sendBtn = container.querySelector('#qa-send-btn');

    let isRecording = false;

    function handleStartListening() {
      if (isRecording) return;
      isRecording = true;
      micBtn.classList.add('recording');
      micStatus.textContent = cur.listening_label;
      transcriptEl.textContent = '...';
      AudioEngine.playTone('click');

      VoiceInputEngine.start(
        cur.lang_code,
        function onResult(data) {
          if (data.interim) {
            transcriptEl.textContent = `"${data.interim}"`;
            if (textInput) textInput.value = data.interim;
          }
          if (data.final) {
            transcriptEl.textContent = `"${data.final}"`;
            if (textInput) textInput.value = data.final;
            handleQuestionSubmission(data.final);
            handleStopListening();
          }
        },
        function onStateChange(status, err) {
          if (status === 'listening') {
            isRecording = true;
            micBtn.classList.add('recording');
            micStatus.textContent = (err && err.mode === 'media_recorder')
              ? 'Recording audio... tap mic to send'
              : cur.listening_label;
          } else if (status === 'transcribing') {
            isRecording = false;
            micBtn.classList.remove('recording');
            micStatus.textContent = 'Transcribing your voice...';
          } else if (status === 'stopped') {
            isRecording = false;
            micBtn.classList.remove('recording');
            micStatus.textContent = cur.tap_to_speak;
          } else if (status === 'needs_text_input' || status === 'permission_denied' || status === 'unsupported' || status === 'error') {
            isRecording = false;
            micBtn.classList.remove('recording');
            micStatus.textContent = status === 'permission_denied'
              ? 'Mic permission blocked. Please type your question below or tap a chip.'
              : 'Type your question below or tap a sample chip (server STT requires API key).';
            if (textInput) {
              textInput.focus();
            }
            logInspectorEvent('VOICE_INPUT_FALLBACK', 'VoiceInputEngine', { status, err });
          }
        }
      );
    }

    function handleStopListening() {
      if (!isRecording) return;
      isRecording = false;
      micBtn.classList.remove('recording');
      micStatus.textContent = cur.tap_to_speak;
      VoiceInputEngine.stop();
    }

    if (micBtn) {
      micBtn.addEventListener('click', () => {
        if (!isRecording) handleStartListening();
        else handleStopListening();
      });
    }

    function submitFromInput() {
      if (!textInput) return;
      const val = textInput.value.trim();
      if (!val) return;
      transcriptEl.textContent = `"${val}"`;
      textInput.value = '';
      handleQuestionSubmission(val);
    }

    if (sendBtn) {
      sendBtn.addEventListener('click', submitFromInput);
    }
    if (textInput) {
      textInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitFromInput();
        }
      });
    }

    container.querySelectorAll('.qa-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        const query = chip.getAttribute('data-query');
        transcriptEl.textContent = `"${query}"`;
        handleQuestionSubmission(query);
      });
    });

    const backBtn = container.querySelector('#s3-back-btn');
    if (backBtn) backBtn.addEventListener('click', () => goToScreen(2));

    const continueBtn = container.querySelector('#s3-continue-btn');
    if (continueBtn) {
      continueBtn.addEventListener('click', () => {
        logInspectorEvent('FLOW_TRANSITION', 'ScreenRouter', { from: 3, to: 4 });
        goToScreen(4);
      });
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderQaThread(pendingQuery = null) {
    const responseArea = document.getElementById('qa-response-area');
    if (!responseArea) return;
    const cur = t();

    if (!state.qaThread.length && !pendingQuery) {
      responseArea.innerHTML = `
        <div class="qa-empty-placeholder">
          <i class="fa-solid fa-circle-question"></i>
          <p>${cur.qa_empty_placeholder || 'Speak, type, or tap any question above to test the deterministic rule-based engine.'}</p>
        </div>
      `;
      return;
    }

    const turnsHtml = state.qaThread.map((turn, idx) => {
      const result = turn.result;
      const isEsc = result.is_escalation;
      const cardClass = isEsc ? 'qa-result-card qa-result-escalation' : 'qa-result-card qa-result-success';
      const isLatest = idx === state.qaThread.length - 1;
      const replayAttr = isLatest ? 'id="replay-qa-speech"' : '';

      return `
        <div class="qa-thread-turn fade-in">
          <div class="qa-user-bubble">${escapeHtml(turn.query)}</div>
          <div class="${cardClass}">
            <div class="qa-result-header">
              <span class="qa-handler-badge"><i class="fa-solid ${result.icon || 'fa-robot'}"></i> ${escapeHtml(result.badge)}</span>
              <button type="button" class="btn-voice-replay" ${replayAttr} data-turn-index="${idx}" title="Replay Voice">
                <i class="fa-solid fa-volume-high"></i>
              </button>
            </div>
            <h3 class="qa-result-headline">${escapeHtml(result.headline)}</h3>
            <p class="qa-result-body">${escapeHtml(result.display_text)}</p>

            ${result.calculation ? `
              <div class="calc-breakdown-box">
                <div class="calc-step-label">Deterministic Formula:</div>
                <div class="calc-step-formula">${escapeHtml(result.calculation.formula)}</div>
              </div>
            ` : ''}

            ${isEsc ? `
              <div class="escalation-alert-banner">
                <i class="fa-solid fa-user-headset"></i>
                <div>
                  <strong>Non-blocking Escalation Flagged</strong>
                  <div class="text-xs">Relationship officer assigned for human review before e-Sign.</div>
                </div>
              </div>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');

    const pendingHtml = pendingQuery ? `
      <div class="qa-thread-turn fade-in">
        <div class="qa-user-bubble">${escapeHtml(pendingQuery)}</div>
        <div class="qa-thinking-card">
          <i class="fa-solid fa-spinner fa-spin"></i>
          <span>Consulting 24×7 KFS Agent...</span>
        </div>
      </div>
    ` : '';

    responseArea.innerHTML = `<div class="qa-thread-list">${turnsHtml}${pendingHtml}</div>`;

    responseArea.querySelectorAll('.btn-voice-replay').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-turn-index'), 10);
        const turn = state.qaThread[idx];
        if (turn && turn.result) {
          state.replaysTriggered++;
          AudioEngine.speak(turn.result.spoken_text, cur.lang_code);
          renderInspector();
        }
      });
    });
  }

  // Handle Q&A Question Execution: Deterministic JS FIRST, optional /api/agent fallback for open-ended queries
  async function handleQuestionSubmission(queryText) {
    const trimmed = (queryText || '').trim();
    if (!trimmed) return;

    const cur = t();
    const kfs = activeKfs();
    let result = QAEngine.processQuery(trimmed, state.selectedLang, kfs);

    // If deterministic QAEngine returned OUT_OF_SCOPE_ESCALATION and backend server is available,
    // allow optional /api/agent (fact-fenced Gemini when key present, clean deterministic fallback when absent).
    if (
      result.handler === 'OUT_OF_SCOPE_ESCALATION' &&
      typeof fetch === 'function' &&
      !isStaticHostingMode()
    ) {
      renderQaThread(trimmed);
      try {
        const history = state.qaThread.slice(-6).flatMap(item => [
          { role: 'user', text: item.query },
          { role: 'assistant', text: item.result.display_text }
        ]);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const res = await fetch('/api/agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            query: trimmed,
            lang: state.selectedLang,
            history: history,
            kfs: kfs
          })
        });
        clearTimeout(timer);
        if (res.ok) {
          const serverResult = await res.json();
          if (serverResult && serverResult.display_text) {
            result = serverResult;
          }
        }
      } catch (_) {
        // Offline / fallback cleanly to deterministic result
      }
    }

    state.qaInteractions.push({
      timestamp: new Date().toISOString(),
      query: trimmed,
      handler: result.handler,
      matched_intent: result.matched_intent,
      is_escalation: Boolean(result.is_escalation),
      needs_clarification: Boolean(result.needs_clarification),
      ai_used: Boolean(result.ai_used)
    });

    state.qaThread.push({
      query: trimmed,
      result: result
    });

    if (result.is_escalation) {
      state.humanAgentNeeded = true;
      if (!state.escalationReasons.includes('OUT_OF_SCOPE_QUESTION')) {
        state.escalationReasons.push('OUT_OF_SCOPE_QUESTION');
      }
    }

    logInspectorEvent(result.ai_used ? 'HYBRID_AI_RESPONSE' : 'RULE_INTENT_MATCH', result.handler, {
      raw_query: trimmed,
      intent: result.matched_intent,
      is_escalation: Boolean(result.is_escalation),
      needs_clarification: Boolean(result.needs_clarification),
      pii_redacted: Boolean(result.pii_redacted),
      calculation: result.calculation || null
    });

    renderQaThread();
    AudioEngine.speak(result.spoken_text, cur.lang_code);
    renderInspector();
  }

  // ==========================================
  // SCREEN 4: Non-Blocking 2-Question Scenario Check + Voice Teach-Back
  // ==========================================
  function fillScenarioTemplate(tpl, vars) {
    let out = String(tpl || '');
    for (const [k, v] of Object.entries(vars)) {
      out = out.split(`{${k}}`).join(String(v));
    }
    return out;
  }

  function getDynamicScenarioData(cur, kfs, qNum) {
    const isDefaultLoan = kfs.loan_id === 'KFS-2026-9921' && kfs.loan_amount === 50000;
    const expectedNet = kfs.net_disbursed;
    const expectedLate3 = kfs.late_fee_per_day * 3;
    const vars = {
      loan: fmtRupees(kfs.loan_amount),
      fee: fmtRupees(kfs.processing_fee),
      net: fmtRupees(expectedNet),
      late: fmtRupees(kfs.late_fee_per_day),
      late3: fmtRupees(expectedLate3)
    };

    if (qNum === 1) {
      if (isDefaultLoan) {
        return {
          title: cur.s4_q1_text,
          spokenTitle: cur.s4_q1_spoken || cur.s4_q1_text,
          expectedAmount: expectedNet,
          correctOptId: 'opt_b',
          options: [
            { id: 'opt_a', label: cur.s4_q1_opt_a, isCorrect: false },
            { id: 'opt_b', label: cur.s4_q1_opt_b, isCorrect: true },
            { id: 'opt_c', label: cur.s4_q1_opt_c, isCorrect: false }
          ],
          explanation: cur.s4_q1_explain,
          spokenExplanation: cur.s4_q1_explain_spoken || cur.s4_q1_explain,
          stateRef: state.scenarioState.q1,
          qNum: 1
        };
      }
      const q1Title = fillScenarioTemplate(
        cur.s4_dyn_q1_text || 'Question 1: How much actual cash will reach your bank account today? (Loan {loan}, Fee {fee})',
        vars
      );
      const q1Spoken = fillScenarioTemplate(
        cur.s4_dyn_q1_spoken || 'Question one: How much actual cash will reach your bank account today?',
        vars
      );
      const q1Explain = fillScenarioTemplate(
        cur.s4_dyn_q1_explain || 'Correct! Net cash is {net} because {fee} processing fee is deducted from {loan} upfront.',
        vars
      );
      return {
        title: q1Title,
        spokenTitle: q1Spoken,
        expectedAmount: expectedNet,
        correctOptId: 'opt_b',
        options: [
          { id: 'opt_a', label: `${fmtRupees(kfs.loan_amount)}`, isCorrect: false },
          { id: 'opt_b', label: `${fmtRupees(expectedNet)} (${fmtRupees(kfs.loan_amount)} - ${fmtRupees(kfs.processing_fee)})`, isCorrect: true },
          { id: 'opt_c', label: `${fmtRupees(Math.max(1000, expectedNet - 3000))}`, isCorrect: false }
        ],
        explanation: q1Explain,
        spokenExplanation: q1Explain,
        stateRef: state.scenarioState.q1,
        qNum: 1
      };
    }

    if (isDefaultLoan) {
      return {
        title: cur.s4_q2_text,
        spokenTitle: cur.s4_q2_spoken || cur.s4_q2_text,
        expectedAmount: expectedLate3,
        correctOptId: 'opt_c',
        options: [
          { id: 'opt_a', label: cur.s4_q2_opt_a, isCorrect: false },
          { id: 'opt_b', label: cur.s4_q2_opt_b, isCorrect: false },
          { id: 'opt_c', label: cur.s4_q2_opt_c, isCorrect: true }
        ],
        explanation: cur.s4_q2_explain,
        spokenExplanation: cur.s4_q2_explain_spoken || cur.s4_q2_explain,
        stateRef: state.scenarioState.q2,
        qNum: 2
      };
    }

    const q2Title = fillScenarioTemplate(
      cur.s4_dyn_q2_text || 'Question 2: If your monthly EMI is 3 days late, how much extra fee applies? ({late}/day)',
      vars
    );
    const q2Spoken = fillScenarioTemplate(
      cur.s4_dyn_q2_spoken || 'Question two: If your monthly EMI is three days late, how much extra fee applies?',
      vars
    );
    const q2Explain = fillScenarioTemplate(
      cur.s4_dyn_q2_explain || 'Correct! The late fee is {late} per day, so 3 days equals {late3}.',
      vars
    );
    return {
      title: q2Title,
      spokenTitle: q2Spoken,
      expectedAmount: expectedLate3,
      correctOptId: 'opt_c',
      options: [
        { id: 'opt_a', label: `${fmtRupees(kfs.late_fee_per_day)}`, isCorrect: false },
        { id: 'opt_b', label: `${fmtRupees(kfs.late_fee_per_day * 2)}`, isCorrect: false },
        { id: 'opt_c', label: `${fmtRupees(expectedLate3)} (3 × ${fmtRupees(kfs.late_fee_per_day)})`, isCorrect: true }
      ],
      explanation: q2Explain,
      spokenExplanation: q2Explain,
      stateRef: state.scenarioState.q2,
      qNum: 2
    };
  }

  function renderAntiCoercionCard(cur, prefix, isScreen5 = false) {
    const title = isScreen5
      ? (cur.s5_anti_coercion_title || 'Pre-Disbursal Anti-Coercion Confirmation')
      : (cur.anti_coercion_title || 'Anti-Coercion & Fair-Lending Check');
    const question = cur.anti_coercion_question || 'Did anyone ask for extra money, commission, or pressure you to sign?';
    const noText = isScreen5
      ? (cur.s5_anti_coercion_no_btn || 'No — Free Consent')
      : (cur.anti_coercion_no_btn || 'No, I understand &amp; consent freely');
    const yesText = isScreen5
      ? (cur.s5_anti_coercion_yes_btn || 'Yes — Flag GRO &amp; Hold')
      : (cur.anti_coercion_yes_btn || 'Yes — Extra fee / pressure (Alert GRO)');
    const noIcon = isScreen5 ? 'fa-check' : 'fa-circle-check';

    return `
      <div id="${prefix}-coercion-box" class="anti-coercion-box ${state.coercionReported ? 'flagged' : ''}">
        <div style="font-weight:800;"><i class="fa-solid fa-shield-halved"></i> ${title}</div>
        <div>${question}</div>
        <div class="coercion-btn-row">
          <button type="button" id="${prefix}-coercion-no-btn" class="btn btn-outline coercion-choice-btn ${!state.coercionReported && state.coercionConfirmed ? 'selected' : ''}">
            <i class="fa-solid ${noIcon}"></i> ${noText}
          </button>
          <button type="button" id="${prefix}-coercion-yes-btn" class="btn btn-warning coercion-choice-btn ${state.coercionReported ? 'selected' : ''}">
            <i class="fa-solid fa-triangle-exclamation"></i> ${yesText}
          </button>
        </div>
      </div>
    `;
  }

  function renderScreen4(container) {
    const cur = t();
    const kfs = activeKfs();
    const qState = state.scenarioState;
    const activeData = getDynamicScenarioData(cur, kfs, qState.currentQuestion);

    container.innerHTML = `
      <div class="screen-card fade-in">
        <div class="kfs-badge-row">
          <span class="badge badge-success"><i class="fa-solid fa-shield-heart"></i> ${cur.s4_non_blocking_badge}</span>
          <span class="badge badge-outline">${cur.question_of_label || 'Question'} ${activeData.qNum} / 2</span>
        </div>

        <h1 class="screen-title">${cur.s4_title}</h1>
        <p class="screen-subtitle">${cur.s4_subtitle}</p>

        <!-- Question Container -->
        <div class="scenario-question-card">
          <div class="scenario-q-header">
            <div class="q-circle">${activeData.qNum}</div>
            <div class="q-text-bold">${activeData.title}</div>
          </div>

          <!-- Voice Teach-Back Box (Speak or Type Amount, Parsed Deterministically) -->
          <div class="voice-teachback-box">
            <div class="voice-teachback-header">
              <span class="voice-teachback-title"><i class="fa-solid fa-microphone-lines"></i> ${cur.s4_voice_box_title || 'Voice Teach-Back (Speak or Type Amount)'}</span>
            </div>
            <div class="s4-voice-controls">
              <button type="button" id="s4-voice-btn" class="btn btn-primary btn-sm s4-mic-btn">
                <i class="fa-solid fa-microphone"></i>
                <span>${cur.s4_speak_answer_btn || 'Speak Answer'}</span>
              </button>
              <input
                type="text"
                id="s4-teachback-input"
                class="qa-text-input"
                style="min-height: 44px;"
                placeholder="${escapeHtml(cur.s4_amount_placeholder || 'Or type amount in ₹...')}"
                aria-label="${escapeHtml(cur.s4_amount_placeholder || 'Spoken or typed scenario answer')}"
              />
              <button type="button" id="s4-teachback-send" class="btn btn-outline btn-sm" style="min-height: 44px;">
                ${cur.s4_check_btn || 'Check'}
              </button>
            </div>
            <div id="s4-spoken-transcript" class="s4-spoken-transcript"></div>
          </div>

          <!-- Fallback Tap Answer Options (Preserved) -->
          <div class="scenario-options-list">
            ${activeData.options.map(opt => `
              <button type="button" class="scenario-opt-btn" data-opt-id="${opt.id}" data-correct="${opt.isCorrect}">
                <div class="opt-indicator"><i class="fa-regular fa-circle"></i></div>
                <div class="opt-label">${opt.label}</div>
              </button>
            `).join('')}
          </div>

          <div id="scenario-feedback-box" class="scenario-feedback-box"></div>
        </div>

        <!-- Open-Ended 1-Sentence Spoken Teach-Back (Evaluates 3 Core Facts Together) -->
        <details class="summary-teachback-card" id="s4-summary-details">
          <summary style="cursor:pointer; font-size:12px; font-weight:800; color:#1e3a8a;">
            <i class="fa-solid fa-comment-dots"></i> ${cur.s4_summary_toggle_title || 'Quick 1-Sentence Spoken Teach-Back (Verify Net Cash, EMI &amp; Late Fee Together)'}
          </summary>
          <p class="text-xs text-muted">${cur.s4_summary_instructions || 'Say or type one sentence stating your cash in bank, monthly EMI, and daily late fee.'}</p>
          <div class="s4-voice-controls">
            <button type="button" id="s4-summary-mic-btn" class="btn btn-primary btn-sm s4-mic-btn">
              <i class="fa-solid fa-microphone"></i>
              <span>${cur.s4_summary_speak_btn || 'Speak Summary'}</span>
            </button>
            <input
              type="text"
              id="s4-summary-input"
              class="qa-text-input"
              style="min-height: 44px;"
              placeholder="${escapeHtml(cur.s4_summary_placeholder || 'Speak or type your loan summary in ₹...')}"
              aria-label="${escapeHtml(cur.s4_summary_placeholder || 'One-sentence summary teach-back')}"
            />
            <button type="button" id="s4-summary-send" class="btn btn-outline btn-sm" style="min-height: 44px;">
              ${cur.s4_summary_verify_btn || 'Verify 3 Facts'}
            </button>
          </div>
          <div id="s4-summary-result"></div>
        </details>

        ${activeData.qNum === 2 ? renderAntiCoercionCard(cur, 's4', false) : ''}

        <!-- Navigation Buttons -->
        <div class="btn-row">
          <button type="button" id="s4-back-btn" class="btn btn-secondary">
            <i class="fa-solid fa-arrow-left"></i>
            <span>${cur.back_btn}</span>
          </button>
          <button type="button" id="s4-continue-btn" class="btn btn-primary btn-flex" disabled>
            <span>${activeData.qNum === 1 ? cur.next_btn : cur.s4_finish_btn}</span>
            <i class="fa-solid fa-arrow-right"></i>
          </button>
        </div>
      </div>
    `;

    AudioEngine.speak(activeData.spokenTitle || activeData.title, cur.lang_code);

    const optionBtns = container.querySelectorAll('.scenario-opt-btn');
    const feedbackBox = container.querySelector('#scenario-feedback-box');
    const continueBtn = container.querySelector('#s4-continue-btn');
    const s4VoiceBtn = container.querySelector('#s4-voice-btn');
    const s4TranscriptEl = container.querySelector('#s4-spoken-transcript');
    const s4TeachbackInput = container.querySelector('#s4-teachback-input');
    const s4TeachbackSend = container.querySelector('#s4-teachback-send');

    function gradeScenarioAttempt({ isCorrect, selectedAnswerId, inputMode, spokenTranscript, parsedAmount }) {
      activeData.stateRef.attempts++;
      activeData.stateRef.selectedAnswer = selectedAnswerId;
      if (spokenTranscript !== undefined) {
        activeData.stateRef.spokenTranscript = spokenTranscript;
      }
      if (parsedAmount !== undefined) {
        activeData.stateRef.parsedAmount = parsedAmount;
      }

      optionBtns.forEach(b => b.classList.remove('selected', 'correct-highlight', 'wrong-highlight'));
      const matchedBtn = Array.from(optionBtns).find(b => b.getAttribute('data-opt-id') === selectedAnswerId);
      if (matchedBtn) matchedBtn.classList.add('selected');

      if (isCorrect) {
        activeData.stateRef.passed = true;
        const rightBtn = Array.from(optionBtns).find(b => b.getAttribute('data-correct') === 'true');
        if (rightBtn) rightBtn.classList.add('correct-highlight');
        AudioEngine.playTone('success');

        feedbackBox.innerHTML = `
          <div class="feedback-success fade-in">
            <i class="fa-solid fa-circle-check text-success"></i>
            <div>
              <strong>${cur.correct_badge || 'Correct!'}</strong>
              <p>${activeData.explanation}</p>
            </div>
          </div>
        `;
        AudioEngine.speak(activeData.spokenExplanation || activeData.explanation, cur.lang_code);
        continueBtn.disabled = false;

        logInspectorEvent('SCENARIO_EVALUATION', 'ScenarioCheckEngine', {
          question: activeData.qNum,
          attempt: activeData.stateRef.attempts,
          inputMode: inputMode,
          parsedAmount: parsedAmount ?? null,
          result: 'PASS',
          agentEscalationNeeded: false
        });
      } else {
        if (matchedBtn) matchedBtn.classList.add('wrong-highlight');
        AudioEngine.playTone('alert');

        if (activeData.stateRef.attempts === 1) {
          state.replaysTriggered++;
          feedbackBox.innerHTML = `
            <div class="feedback-retry fade-in">
              <i class="fa-solid fa-circle-exclamation text-warning"></i>
              <div>
                <strong>${cur.s4_retry_notice}</strong>
                <p>${activeData.explanation}</p>
              </div>
            </div>
          `;
          AudioEngine.speak(cur.s4_retry_notice + ' ' + (activeData.spokenExplanation || activeData.explanation), cur.lang_code);

          logInspectorEvent('SCENARIO_EVALUATION', 'ScenarioCheckEngine', {
            question: activeData.qNum,
            attempt: 1,
            inputMode: inputMode,
            parsedAmount: parsedAmount ?? null,
            result: 'MISS_ATTEMPT_1',
            action: 'REPLAY_EXPLANATION'
          });
        } else {
          state.humanAgentNeeded = true;
          if (!state.escalationReasons.includes(`MISSED_Q${activeData.qNum}_TWICE`)) {
            state.escalationReasons.push(`MISSED_Q${activeData.qNum}_TWICE`);
          }

          feedbackBox.innerHTML = `
            <div class="feedback-escalate fade-in">
              <i class="fa-solid fa-user-shield text-info"></i>
              <div>
                <strong>${cur.s4_escalation_assigned}</strong>
                <p class="text-xs">Correct explanation: ${activeData.explanation}</p>
              </div>
            </div>
          `;
          AudioEngine.speak(cur.s4_escalation_assigned, cur.lang_code);
          continueBtn.disabled = false; // Never block Screen 4 -> Screen 5 progression!

          logInspectorEvent('SCENARIO_EVALUATION', 'ScenarioCheckEngine', {
            question: activeData.qNum,
            attempt: activeData.stateRef.attempts,
            inputMode: inputMode,
            parsedAmount: parsedAmount ?? null,
            result: 'MISS_ATTEMPT_2',
            action: 'FLAG_HUMAN_AGENT_CONTINUE',
            human_agent_needed: true
          });
        }
      }

      renderInspector();
    }

    function handleSpokenTeachBack(transcript) {
      const clean = (transcript || '').trim();
      if (!clean) return;
      const parsed = QAEngine.parseSpokenAmount(clean, activeData.expectedAmount);
      const isCorrect = parsed !== null && parsed === activeData.expectedAmount;

      if (s4TranscriptEl) {
        s4TranscriptEl.classList.add('visible');
        s4TranscriptEl.innerHTML = `${cur.s4_you_said_prefix || 'You said:'} <strong>"${escapeHtml(clean)}"</strong> → ${cur.s4_parsed_amount_label || 'Parsed Amount:'} <strong>${parsed !== null ? fmtRupees(parsed) : (cur.s4_not_recognized || 'Not recognized')}</strong>`;
      }

      gradeScenarioAttempt({
        isCorrect: isCorrect,
        selectedAnswerId: isCorrect ? activeData.correctOptId : 'voice_teachback_miss',
        inputMode: 'voice_teachback',
        spokenTranscript: clean,
        parsedAmount: parsed
      });
    }

    let s4Recording = false;
    if (s4VoiceBtn) {
      s4VoiceBtn.addEventListener('click', () => {
        if (s4Recording) {
          s4Recording = false;
          s4VoiceBtn.classList.remove('recording');
          VoiceInputEngine.stop();
          return;
        }
        s4Recording = true;
        s4VoiceBtn.classList.add('recording');
        AudioEngine.playTone('click');
        VoiceInputEngine.start(
          cur.lang_code,
          function(data) {
            if (data.interim && s4TeachbackInput) {
              s4TeachbackInput.value = data.interim;
            }
            if (data.final) {
              s4Recording = false;
              s4VoiceBtn.classList.remove('recording');
              if (s4TeachbackInput) s4TeachbackInput.value = data.final;
              handleSpokenTeachBack(data.final);
              VoiceInputEngine.stop();
            }
          },
          function(status, detail) {
            if (status === 'listening') {
              s4Recording = true;
              s4VoiceBtn.classList.add('recording');
            } else if (status === 'transcribing') {
              s4Recording = false;
              s4VoiceBtn.classList.remove('recording');
              if (s4TranscriptEl) {
                s4TranscriptEl.classList.add('visible');
                s4TranscriptEl.textContent = 'Transcribing voice answer...';
              }
            } else if (status === 'stopped') {
              s4Recording = false;
              s4VoiceBtn.classList.remove('recording');
            } else if (status === 'needs_text_input' || status === 'permission_denied' || status === 'unsupported' || status === 'error') {
              s4Recording = false;
              s4VoiceBtn.classList.remove('recording');
              if (s4TranscriptEl) {
                s4TranscriptEl.classList.add('visible');
                s4TranscriptEl.textContent = 'Voice transcription unavailable here — type the spoken amount below or tap an option.';
              }
              if (s4TeachbackInput) s4TeachbackInput.focus();
              logInspectorEvent('SCENARIO_MIC_FALLBACK', 'VoiceInputEngine', { status, detail });
            }
          }
        );
      });
    }

    if (s4TeachbackSend && s4TeachbackInput) {
      s4TeachbackSend.addEventListener('click', () => handleSpokenTeachBack(s4TeachbackInput.value));
      s4TeachbackInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleSpokenTeachBack(s4TeachbackInput.value);
        }
      });
    }

    const s4SummaryMicBtn = container.querySelector('#s4-summary-mic-btn');
    const s4SummaryInput = container.querySelector('#s4-summary-input');
    const s4SummarySend = container.querySelector('#s4-summary-send');
    const s4SummaryResult = container.querySelector('#s4-summary-result');

    function evaluateOneSentenceTeachBack(rawText) {
      const clean = String(rawText || '').trim();
      if (!clean || typeof QAEngine.parseTeachBackSummary !== 'function') return;
      state.summaryTeachBackAttempts++;
      const res = QAEngine.parseTeachBackSummary(clean, kfs, cur.lang_code);
      state.summaryTeachBack = res;

      if (s4SummaryResult) {
        const factLabelMap = {
          net_disbursed: cur.s4_fact_net_label || 'Net Cash in Bank',
          monthly_emi: cur.s4_fact_emi_label || 'Monthly EMI',
          late_fee_per_day: cur.s4_fact_late_label || 'Daily Late Fee'
        };
        const pills = Object.values(res.checks).map(c => {
          const valText = c.key === 'late_fee_per_day'
            ? `${fmtRupees(c.expected)}${cur.term_per_day || '/day'}`
            : c.formattedExpected;
          const statusWord = c.passed ? (cur.s4_fact_understood || 'Understood') : (cur.s4_fact_missed || 'Missed');
          return `
            <span class="teachback-fact-pill ${c.passed ? 'pass' : 'miss'}">
              <i class="fa-solid ${c.passed ? 'fa-circle-check' : 'fa-circle-xmark'}"></i>
              ${escapeHtml(factLabelMap[c.key] || c.label)}: ${escapeHtml(valText)} (${escapeHtml(statusWord)})
            </span>
          `;
        }).join('');
        const verifiedBadge = fillScenarioTemplate(
          cur.s4_verified_count_tpl || '{matched}/{total} verified',
          { matched: res.matched_count, total: res.total_checks }
        );
        s4SummaryResult.innerHTML = `
          <div style="display:flex; flex-direction:column; gap:6px; margin-top:6px;">
            <div class="text-xs">${cur.s4_you_said_prefix || 'You said:'} <strong>"${escapeHtml(clean)}"</strong> (${escapeHtml(verifiedBadge)})</div>
            <div class="teachback-fact-grid">${pills}</div>
            <div class="text-xs font-bold" style="color:${res.all_passed ? '#065f46' : '#991b1b'};">${escapeHtml(res.feedback_text)}</div>
          </div>
        `;
      }

      if (res.all_passed) {
        qState.q1.passed = true;
        qState.q1.attempts = Math.max(1, qState.q1.attempts);
        qState.q2.passed = true;
        qState.q2.attempts = Math.max(1, qState.q2.attempts);
        qState.currentQuestion = 2;
        if (continueBtn) continueBtn.disabled = false;
        AudioEngine.playTone('success');
      } else {
        AudioEngine.playTone('alert');
        if (state.summaryTeachBackAttempts >= 2) {
          state.humanAgentNeeded = true;
          if (!state.escalationReasons.includes('SUMMARY_TEACHBACK_MISSED_TWICE')) {
            state.escalationReasons.push('SUMMARY_TEACHBACK_MISSED_TWICE');
          }
          if (continueBtn) continueBtn.disabled = false;
        }
      }

      AudioEngine.speak(res.feedback_text, cur.lang_code);
      logInspectorEvent('OPEN_TEACHBACK_EVALUATION', 'ParseTeachBackSummary', {
        matched: res.matched_count,
        missed: res.missed_facts,
        all_passed: res.all_passed
      });
      renderInspector();
    }

    if (s4SummarySend && s4SummaryInput) {
      s4SummarySend.addEventListener('click', () => evaluateOneSentenceTeachBack(s4SummaryInput.value));
      s4SummaryInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          evaluateOneSentenceTeachBack(s4SummaryInput.value);
        }
      });
    }

    if (s4SummaryMicBtn) {
      s4SummaryMicBtn.addEventListener('click', () => {
        VoiceInputEngine.start(
          cur.lang_code,
          (data) => {
            if (data.interim && s4SummaryInput) s4SummaryInput.value = data.interim;
            if (data.final) {
              if (s4SummaryInput) s4SummaryInput.value = data.final;
              evaluateOneSentenceTeachBack(data.final);
              VoiceInputEngine.stop();
            }
          },
          (status) => {
            if (status === 'needs_text_input' || status === 'unsupported' || status === 'error') {
              if (s4SummaryInput) s4SummaryInput.focus();
            }
          }
        );
      });
    }

    const s4CoercionNo = container.querySelector('#s4-coercion-no-btn');
    const s4CoercionYes = container.querySelector('#s4-coercion-yes-btn');
    const s4CoercionBox = container.querySelector('#s4-coercion-box');
    if (s4CoercionNo && s4CoercionYes && s4CoercionBox) {
      s4CoercionNo.addEventListener('click', () => {
        clearCoercionFlag(state);
        s4CoercionBox.classList.remove('flagged');
        s4CoercionNo.classList.add('selected');
        s4CoercionYes.classList.remove('selected');
        AudioEngine.playTone('success');
        logInspectorEvent('ANTI_COERCION_CHECK', 'BorrowerAttestation', {
          coercionReported: false,
          human_agent_needed: state.humanAgentNeeded
        });
        renderInspector();
      });
      s4CoercionYes.addEventListener('click', () => {
        state.coercionReported = true;
        state.coercionConfirmed = true;
        state.humanAgentNeeded = true;
        if (!state.escalationReasons.includes('COERCION_OR_BRIBE_REPORTED')) {
          state.escalationReasons.push('COERCION_OR_BRIBE_REPORTED');
        }
        s4CoercionBox.classList.add('flagged');
        s4CoercionYes.classList.add('selected');
        s4CoercionNo.classList.remove('selected');
        if (continueBtn) continueBtn.disabled = false;
        AudioEngine.playTone('alert');
        logInspectorEvent('ANTI_COERCION_GRO_ALERT', 'BorrowerAttestation', {
          coercionReported: true,
          human_agent_needed: true,
          gro_phone: (kfs.grievance_redressal_officer && kfs.grievance_redressal_officer.phone) || '+91 1800-419-5521'
        });
        renderInspector();
      });
    }

    optionBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const isCorrect = btn.getAttribute('data-correct') === 'true';
        const optId = btn.getAttribute('data-opt-id');
        gradeScenarioAttempt({
          isCorrect: isCorrect,
          selectedAnswerId: optId,
          inputMode: 'tap_option'
        });
      });
    });

    const backBtn = container.querySelector('#s4-back-btn');
    if (backBtn) {
      backBtn.addEventListener('click', () => {
        if (qState.currentQuestion === 2) {
          qState.currentQuestion = 1;
          renderScreen4(container);
        } else {
          goToScreen(3);
        }
      });
    }

    if (continueBtn) {
      continueBtn.addEventListener('click', () => {
        if (qState.currentQuestion === 1) {
          qState.currentQuestion = 2;
          renderScreen4(container);
        } else {
          logInspectorEvent('FLOW_TRANSITION', 'ScreenRouter', { from: 4, to: 5 });
          goToScreen(5);
        }
      });
    }
  }

  // ==========================================
  // SCREEN 5: Acknowledgement Record + Consent Gate + SHA-256
  // ==========================================
  async function persistAuditRecord(finalRecord) {
    if (typeof fetch !== 'function' || isStaticHostingMode()) {
      state.lastAuditSaveStatus = 'browser_only_demo';
      return;
    }
    try {
      const res = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(finalRecord)
      });
      if (res.ok) {
        const data = await res.json();
        state.lastAuditSaveStatus = `saved_server (${data.total_records || 1} total)`;
        logInspectorEvent('AUDIT_PERSIST', 'AuditStore', {
          saved: true,
          session_id: finalRecord.session_id,
          receipt: data.server_receipt_sha256
        });
        const badge = document.getElementById('audit-persist-status');
        if (badge) {
          badge.innerHTML = `<i class="fa-solid fa-database"></i> Persisted to server audit file (<code>data/audit-records.json</code>)`;
        }
      }
    } catch (_) {
      state.lastAuditSaveStatus = 'browser_only_demo';
    }
  }

  function renderScreen5(container) {
    const cur = t();
    const finalRecord = buildFinalRecord();
    const isHeld = finalRecord.disbursal_status === 'HOLD_FOR_HUMAN_AGENT';

    container.innerHTML = `
      <div class="screen-card fade-in">
        <div class="kfs-badge-row">
          <span class="badge badge-success"><i class="fa-solid fa-circle-check"></i> ${cur.verification_completed_badge || 'Verification Completed'}</span>
          ${isHeld
            ? `<span class="badge badge-warning"><i class="fa-solid fa-user-clock"></i> ${cur.hold_badge_label || 'Hold for Human Loan Officer'}</span>`
            : `<span class="badge badge-primary"><i class="fa-solid fa-fingerprint"></i> ${cur.ready_for_esign_badge || 'Ready for e-Sign'}</span>`}
        </div>

        <h1 class="screen-title">${cur.s5_title}</h1>
        <p class="screen-subtitle">${cur.s5_subtitle}</p>
        <div style="margin-bottom: 10px;">
          <button type="button" id="s5-listen-status-btn" class="btn btn-outline btn-xs">
            <i class="fa-solid fa-volume-high"></i>
            <span>${cur.s5_listen_status_btn || 'Listen to Final Status'}</span>
          </button>
        </div>

        ${isHeld ? `
          <div class="hold-handoff-banner" id="human-handoff-notice">
            <i class="fa-solid fa-user-shield"></i>
            <div>
              <strong>${cur.hold_handoff_title || 'Human Loan Officer Handoff Required (e-Sign Held)'}</strong>
              <div>${cur.hold_handoff_desc || 'Because a borrower question needed human review, coercion was flagged, or comprehension check was missed twice, direct e-Sign is paused (<code>HOLD_FOR_HUMAN_AGENT</code>). A verified human loan officer will call to confirm understanding before disbursal.'}</div>
            </div>
          </div>
        ` : ''}

        ${state.coercionReported ? `
          <div class="anti-coercion-box flagged" id="coercion-gro-alert">
            <div><i class="fa-solid fa-bell"></i> ${fillScenarioTemplate(
              cur.gro_coercion_alert_tpl || '<strong>GRO Anti-Coercion Alert Raised:</strong> You reported extra money demand or pressure. Loan e-Sign is held (<code>HOLD_FOR_HUMAN_AGENT</code>) and Grievance Redressal Officer <strong>{name} ({phone})</strong> has been notified.',
              { name: escapeHtml(finalRecord.grievance_redressal_officer.name), phone: escapeHtml(finalRecord.grievance_redressal_officer.phone) }
            )}</div>
          </div>
        ` : ''}

        <div class="info-banner audit-banner">
          <i class="fa-solid fa-server"></i>
          <div>
            <strong>${cur.s5_simulated_notice}</strong>
            <div class="text-xs text-muted" id="audit-persist-status">Compliant with RBI digital lending guidelines for explicit verbal disclosure &amp; SHA-256 integrity.</div>
          </div>
        </div>

        <!-- Visual Acknowledgement Card -->
        <div class="ack-visual-card">
          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-hashtag"></i> ${cur.s5_session_id}:</span>
            <span class="ack-value font-mono font-bold">${finalRecord.session_id}</span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-user"></i> ${cur.borrower_label || 'Borrower'}:</span>
            <span class="ack-value font-bold">${finalRecord.borrower_name} (${finalRecord.loan_id})</span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-language"></i> ${cur.s5_lang_used}:</span>
            <span class="ack-value font-bold text-primary">${finalRecord.language_used} (${finalRecord.language_code})</span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-list-check"></i> ${cur.s5_terms_covered}:</span>
            <span class="ack-value text-sm">${fmtRupees(finalRecord.terms_covered.loan_amount)} loan · ${fmtRupees(finalRecord.terms_covered.net_disbursed)} net · ${fmtRupees(finalRecord.terms_covered.monthly_emi)} EMI</span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-rotate-right"></i> ${cur.s5_replays}:</span>
            <span class="ack-value font-bold">${finalRecord.replays_triggered}</span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-user-shield"></i> ${cur.s5_agent_flagged}:</span>
            <span class="ack-value">
              ${finalRecord.agent_flagged
                ? `<span class="badge badge-warning"><i class="fa-solid fa-triangle-exclamation"></i> Yes (${finalRecord.escalation_reasons.join(', ')})</span>`
                : `<span class="badge badge-success"><i class="fa-solid fa-circle-check"></i> No (Clean Pass)</span>`}
            </span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-regular fa-clock"></i> ${cur.s5_consent_time}:</span>
            <span class="ack-value font-mono text-xs">${finalRecord.consent_timestamp || 'Captured'}</span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-file-contract"></i> Proposal ID / Validity:</span>
            <span class="ack-value font-mono text-xs">${escapeHtml(finalRecord.unique_proposal_id)} · ${finalRecord.kfs_validity_working_days} Working Days</span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-percent"></i> True RBI APR (IRR):</span>
            <span class="ack-value text-sm">
              <strong>${escapeHtml(finalRecord.apr_analysis.effective_rbi_apr)}</strong>
              ${finalRecord.apr_analysis.apr_mismatch_warning
                ? `<span class="badge badge-warning">Printed: ${escapeHtml(finalRecord.apr_analysis.printed_apr)}</span>`
                : `<span class="badge badge-success">Verified Match</span>`}
            </span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-headset"></i> GRO Contact:</span>
            <span class="ack-value text-xs">${escapeHtml(finalRecord.grievance_redressal_officer.name)} (${escapeHtml(finalRecord.grievance_redressal_officer.phone)})</span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-scale-balanced"></i> RBI Baselines:</span>
            <span class="ack-value text-xs">${escapeHtml((finalRecord.regulatory_baselines || []).join(' · '))}</span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-lock"></i> Disbursal Status:</span>
            <span class="ack-value font-bold ${isHeld ? 'text-warning' : 'text-success'}">
              ${isHeld ? '<i class="fa-solid fa-pause"></i> HOLD_FOR_HUMAN_AGENT' : `<i class="fa-solid fa-check"></i> ${cur.status_approved_for_esign || 'PROCEED_TO_ESIGN'}`}
            </span>
          </div>
        </div>

        <!-- QR Code Take-Home Receipt -->
        ${!isStaticHostingMode() ? `
          <div class="qr-receipt-card" id="qr-receipt-card">
            <img
              id="s5-qr-img"
              class="qr-receipt-img"
              src="/api/qr/${encodeURIComponent(finalRecord.session_id)}"
              alt="QR Code for Borrower Take-Home KFS Receipt"
            />
            <div class="qr-receipt-meta">
              <div class="qr-receipt-title"><i class="fa-solid fa-qrcode"></i> Scan Take-Home Receipt &amp; Audio Replay</div>
              <div class="text-xs text-muted">Borrowers can scan this QR code anytime to view verified KFS terms and replay their audio summary on their own phone.</div>
              <a
                id="s5-receipt-link"
                class="qr-receipt-link"
                href="/receipt/${encodeURIComponent(finalRecord.session_id)}"
                target="_blank"
                rel="noopener"
              >
                <i class="fa-solid fa-arrow-up-right-from-square"></i>
                <span>Open Take-Home Receipt</span>
              </a>
            </div>
          </div>
        ` : `
          <div class="static-demo-banner" id="static-receipt-fallback">
            <div><strong>QR Receipt &amp; Server Audit Disabled in Static Mode:</strong> Persistent server receipts require the Express backend.</div>
            <div><a href="https://kfs-vaani-production.up.railway.app" target="_blank" rel="noopener">Open live server at kfs-vaani-production.up.railway.app</a> or copy your verified Audit JSON below.</div>
          </div>
        `}

        <!-- JSON Output Viewer with Copy & SHA-256 Integrity Verification -->
        <div class="json-viewer-section">
          <div class="json-header">
            <span><i class="fa-solid fa-code"></i> Structured Audit Payload (JSON)</span>
            <div style="display: flex; gap: 6px;">
              <button type="button" id="verify-integrity-btn" class="btn btn-outline btn-xs">
                <i class="fa-solid fa-shield-check"></i> Verify Record Integrity
              </button>
              <button type="button" id="copy-json-btn" class="btn btn-outline btn-xs">
                <i class="fa-regular fa-copy"></i> ${cur.copy_json_btn || 'Copy JSON'}
              </button>
            </div>
          </div>
          <div id="integrity-verify-result"></div>
          <pre class="json-code-box"><code id="final-record-json-code">${escapeHtml(JSON.stringify(finalRecord, null, 2))}</code></pre>
        </div>

        <!-- Mandatory Anti-Coercion / Anti-Bribe Confirmation Before e-Sign -->
        ${renderAntiCoercionCard(cur, 's5', true)}

        <!-- Action Buttons -->
        <div class="final-actions-column">
          <button type="button" id="proceed-esign-btn" class="btn btn-success btn-block btn-lg" ${isHeld ? 'disabled' : ''}>
            <i class="fa-solid ${isHeld ? 'fa-user-clock' : 'fa-file-signature'}"></i>
            <span>${isHeld ? (cur.hold_esign_btn_label || 'e-Sign Held (Human Agent Handoff Required)') : cur.s5_proceed_esign}</span>
          </button>
          <button type="button" id="restart-flow-btn" class="btn btn-outline btn-block">
            <i class="fa-solid fa-arrow-rotate-left"></i>
            <span>${cur.restart_flow_btn || 'Restart Demo Verification'}</span>
          </button>
        </div>
      </div>
    `;

    // Recompute via WebCrypto crypto.subtle.digest('SHA-256', ...) cleanly & persist to backend
    if (typeof kfsLib.computeRecordChecksumAsync === 'function') {
      kfsLib.computeRecordChecksumAsync(finalRecord).then(digest => {
        finalRecord.integrity_checksum = digest;
        const codeEl = container.querySelector('#final-record-json-code');
        if (codeEl) codeEl.textContent = JSON.stringify(finalRecord, null, 2);
        persistAuditRecord(finalRecord);
      });
    } else {
      persistAuditRecord(finalRecord);
    }

    const verifyBtn = container.querySelector('#verify-integrity-btn');
    const verifyOut = container.querySelector('#integrity-verify-result');
    if (verifyBtn && verifyOut) {
      verifyBtn.addEventListener('click', async () => {
        const recomputed = typeof kfsLib.computeRecordChecksumAsync === 'function'
          ? await kfsLib.computeRecordChecksumAsync(finalRecord)
          : finalRecord.integrity_checksum;
        const matched = recomputed === finalRecord.integrity_checksum;
        AudioEngine.playTone(matched ? 'success' : 'alert');
        verifyOut.innerHTML = `
          <div class="integrity-verify-box ${matched ? '' : 'mismatch'} fade-in">
            <strong><i class="fa-solid ${matched ? 'fa-circle-check' : 'fa-circle-xmark'}"></i> ${matched ? 'SHA-256 Integrity Verified (Tamper-Free)' : 'Integrity Check Mismatch'}</strong>
            <div class="font-mono text-xs mt-2">${escapeHtml(recomputed)}</div>
          </div>
        `;
        logInspectorEvent('INTEGRITY_VERIFY', 'CryptoSubtleSHA256', { matched, checksum: recomputed });
      });
    }

    const copyBtn = container.querySelector('#copy-json-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const jsonPayload = JSON.stringify(finalRecord, null, 2);
        const copied = await copyTextToClipboard(jsonPayload);
        if (copied) {
          copyBtn.innerHTML = '<i class="fa-solid fa-check"></i> Copied!';
          AudioEngine.playTone('success');
          setTimeout(() => {
            copyBtn.innerHTML = `<i class="fa-regular fa-copy"></i> ${cur.copy_json_btn || 'Copy JSON'}`;
          }, 2000);
        } else {
          AudioEngine.playTone('alert');
          const codeBox = container.querySelector('#final-record-json-code');
          if (codeBox && window.getSelection) {
            const range = document.createRange();
            range.selectNodeContents(codeBox);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
          }
          alert('Browser blocked automatic clipboard access. The JSON payload above has been selected for manual copy.');
        }
      });
    }

    const esignBtn = container.querySelector('#proceed-esign-btn');
    if (esignBtn) {
      esignBtn.addEventListener('click', () => {
        if (isHeld) return;
        const kfs = activeKfs();
        AudioEngine.playTone('success');
        alert(`Simulated e-Sign Complete!\n\nPayload cryptographically paired with Aadhaar / e-Sign packet.\nLoan ${kfs.loan_id} marked ready for disbursal to ${kfs.disbursal_bank_account}.`);
        logInspectorEvent('ESIGN_HANDOFF', 'LenderIntegrationBridge', {
          status: 'SUCCESS',
          session_id: finalRecord.session_id,
          payload_hash: finalRecord.integrity_checksum
        });
      });
    }

    const s5ListenStatusBtn = container.querySelector('#s5-listen-status-btn');
    if (s5ListenStatusBtn) {
      s5ListenStatusBtn.addEventListener('click', () => {
        if (typeof AudioEngine.unlock === 'function') AudioEngine.unlock();
        const tCov = finalRecord.terms_covered;
        const isRadhikaDefault = tCov.loan_amount === 50000 && tCov.net_disbursed === 47000 && tCov.monthly_emi === 4600;
        let msg = isHeld
          ? `Your acknowledgement record is saved, and your application is currently held for a human loan officer review. Loan ${tCov.loan_amount} rupees, net cash ${tCov.net_disbursed} rupees.`
          : `Verification complete and ready for e-Sign. Loan amount ${tCov.loan_amount} rupees, net cash reaching your bank ${tCov.net_disbursed} rupees, monthly EMI ${tCov.monthly_emi} rupees.`;
        if (state.selectedLang === 'ml') {
          msg = isHeld
            ? `നിങ്ങളുടെ സ്ഥിരീകരണ രേഖ തയ്യാറാണ്. ഹ്യൂമൻ ലോൺ ഓഫീസർ പരിശോധിച്ച ശേഷമേ ഇ-സൈൻ തുടരുകയുള്ളൂ.`
            : (isRadhikaDefault
                ? `സ്ഥിരീകരണം പൂർത്തിയായി, ഇ-സൈനിനായി തയ്യാറാണ്. വായ്പ അൻപതിനായിരം രൂപ, ബാങ്കിൽ എത്തുന്നത് നാൽപ്പത്തിയേഴായിരം രൂപ, പ്രതിമാസ തവണ നാലായിരത്തി അറുന്നൂറ് രൂപ.`
                : `സ്ഥിരീകരണം പൂർത്തിയായി, ഇ-സൈനിനായി തയ്യാറാണ്. വായ്പ ${tCov.loan_amount} രൂപ, ബാങ്കിൽ എത്തുന്നത് ${tCov.net_disbursed} രൂപ, പ്രതിമാസ തവണ ${tCov.monthly_emi} രൂപ.`);
        } else if (state.selectedLang === 'hi') {
          msg = isHeld
            ? `आपका पावती रिकॉर्ड तैयार है। ऋण अधिकारी की समीक्षा के बाद ही ई-साइन आगे बढ़ेगा।`
            : `सत्यापन पूर्ण हुआ और ई-साइन के लिए तैयार है। लोन राशि ${tCov.loan_amount} रुपये, बैंक में ${tCov.net_disbursed} रुपये और मासिक किस्त ${tCov.monthly_emi} रुपये।`;
        } else if (state.selectedLang === 'ta') {
          msg = isHeld
            ? `உங்கள் ஒப்புதல் ஆவணம் தயாராக உள்ளது. கடன் அதிகாரி சரிபார்த்த பின் இ-சைன் தொடரும்.`
            : (isRadhikaDefault
                ? `உறுதிப்படுத்தல் முடிந்தது, இ-சைன் செய்ய தயார். கடன் ஐம்பதாயிரம் ரூபாய், வங்கி வரவு நாற்பத்தேழாயிரம் ரூபாய், மாதத் தவணை நான்காயிரத்து அறுநூறு ரூபாய்.`
                : `உறுதிப்படுத்தல் முடிந்தது, இ-சைன் செய்ய தயார். கடன் ${tCov.loan_amount} ரூபாய், வங்கி வரவு ${tCov.net_disbursed} ரூபாய், மாதத் தவணை ${tCov.monthly_emi} ரூபாய்.`);
        }
        logInspectorEvent('FINAL_STATUS_READOUT_TTS', 'AudioEngine', { status: finalRecord.disbursal_status });
        AudioEngine.speak(msg, cur.lang_code);
      });
    }

    const s5CoercionNo = container.querySelector('#s5-coercion-no-btn');
    const s5CoercionYes = container.querySelector('#s5-coercion-yes-btn');
    if (s5CoercionNo) {
      s5CoercionNo.addEventListener('click', () => {
        clearCoercionFlag(state);
        s5CoercionNo.classList.add('selected');
        if (s5CoercionYes) s5CoercionYes.classList.remove('selected');
        const box = container.querySelector('#s5-coercion-box');
        if (box) box.classList.remove('flagged');
        AudioEngine.playTone('success');
        logInspectorEvent('ANTI_COERCION_CHECK', 'Screen5Confirmation', {
          coercionReported: false,
          human_agent_needed: state.humanAgentNeeded
        });
        renderScreen5(container);
        renderInspector();
      });
    }
    if (s5CoercionYes) {
      s5CoercionYes.addEventListener('click', () => {
        state.coercionReported = true;
        state.coercionConfirmed = true;
        state.humanAgentNeeded = true;
        s5CoercionYes.classList.add('selected');
        if (s5CoercionNo) s5CoercionNo.classList.remove('selected');
        if (!state.escalationReasons.includes('COERCION_OR_BRIBE_REPORTED')) {
          state.escalationReasons.push('COERCION_OR_BRIBE_REPORTED');
        }
        AudioEngine.playTone('alert');
        logInspectorEvent('ANTI_COERCION_GRO_ALERT', 'Screen5Confirmation', {
          coercionReported: true,
          human_agent_needed: true,
          disbursal_status: 'HOLD_FOR_HUMAN_AGENT'
        });
        renderScreen5(container);
        renderInspector();
      });
    }

    const restartBtn = container.querySelector('#restart-flow-btn');
    if (restartBtn) {
      restartBtn.addEventListener('click', () => {
        state.sessionId = generateSessionId();
        state.consentGiven = false;
        state.consentTimestamp = null;
        state.replaysTriggered = 0;
        state.qaInteractions = [];
        state.qaThread = [];
        state.scenarioState = createFreshScenarioState();
        state.humanAgentNeeded = false;
        state.escalationReasons = [];
        state.coercionReported = false;
        state.coercionConfirmed = false;
        state.summaryTeachBack = null;
        state.summaryTeachBackAttempts = 0;
        state.lastAuditSaveStatus = null;
        goToScreen(1);
      });
    }
  }

  // Construct final immutable audit payload with real canonical SHA-256 checksum
  function buildFinalRecord(customState, customKfs) {
    const st = customState || state;
    const kfs = customKfs || activeKfs();
    const LANG_META = {
      ml: { lang_name: 'മലയാളം', lang_code: 'ml-IN' },
      hi: { lang_name: 'हिन्दी', lang_code: 'hi-IN' },
      ta: { lang_name: 'தமிழ்', lang_code: 'ta-IN' },
      en: { lang_name: 'English', lang_code: 'en-IN' }
    };
    const cur = (customState ? LANG_META[st.selectedLang] : t()) || LANG_META[st.selectedLang] || LANG_META.en;
    const disbursalStatus = computeDisbursalStatus(st.humanAgentNeeded, st.scenarioState, st);
    const summary = typeof kfsLib.calculateLoanSummary === 'function' ? kfsLib.calculateLoanSummary(kfs) : null;
    const firewall = typeof kfsLib.evaluateRbiComplianceFirewall === 'function'
      ? kfsLib.evaluateRbiComplianceFirewall(kfs)
      : null;
    const baselines = kfs.regulatory_baselines || kfsLib.RBI_REGULATORY_BASELINES || [
      'RBI KFS Circular Apr 15, 2024 (RBI/2024-25/18)',
      'RBI Digital Lending Master Directions Nov 28, 2025 (DOR.CRE.REC.266)',
      'RBI Microfinance Master Directions Nov 28, 2025 (DOR.MCS.REC.281)',
      'RBI Penal Charges Fair Lending Practice (RBI/2023-24/53)',
      'RBI Dark Patterns & Mis-selling Amendment Jun 15, 2026 (DOR.MCS.REC.102)',
      'RBI RAAI Guidance Dec 10, 2026 (RBI/2026-27/327)'
    ];
    const gro = kfs.grievance_redressal_officer || {
      name: 'Meera Menon',
      phone: '+91 1800-419-5521',
      email: 'gro@bharatvikas-demo.in'
    };

    const transcript = (st.qaInteractions || []).map(i => ({
      timestamp: i.timestamp,
      query: i.query,
      handler: i.handler,
      intent: i.matched_intent,
      is_escalation: Boolean(i.is_escalation)
    }));

    const baseRecord = {
      session_id: st.sessionId,
      timestamp: new Date().toISOString(),
      borrower_id: kfs.borrower_id || kfs.loan_id || 'BRW-9921',
      borrower_name: kfs.borrower_name,
      loan_id: kfs.loan_id,
      unique_proposal_id: kfs.unique_proposal_id || 'PROP-BVMC-2026-9921',
      kfs_validity_working_days: kfs.kfs_validity_working_days || 3,
      direct_bank_disbursal_verified: kfs.direct_bank_disbursal_verified !== false,
      grievance_redressal_officer: gro,
      kfs_hash: kfs.data_integrity_hash,
      language_used: cur.lang_name,
      language_code: cur.lang_code,
      terms_covered: {
        loan_amount: kfs.loan_amount,
        processing_fee: kfs.processing_fee,
        net_disbursed: kfs.net_disbursed,
        monthly_emi: kfs.monthly_emi,
        tenure_months: kfs.tenure_months,
        late_fee_per_day: kfs.late_fee_per_day,
        cooling_off_days: kfs.cooling_off_days,
        foreclosure_charge: kfs.foreclosure_charge,
        annual_percentage_rate: kfs.annual_percentage_rate,
        true_rbi_irr_apr: summary ? summary.effective_apr_formatted : '30.78% p.a.'
      },
      apr_analysis: summary ? {
        printed_apr: kfs.annual_percentage_rate,
        nominal_irr: summary.nominal_irr_formatted,
        effective_rbi_apr: summary.effective_apr_formatted,
        apr_mismatch_warning: summary.apr_mismatch_warning,
        apr_mismatch_message: summary.apr_mismatch_message
      } : null,
      foir_analysis: summary && summary.foir ? summary.foir : null,
      regulatory_baselines: Array.from(baselines),
      user_transcript: transcript,
      replays_triggered: st.replaysTriggered || 0,
      scenario_evaluation: {
        q1_cash_in_bank: st.scenarioState.q1,
        q2_late_fee: st.scenarioState.q2,
        summary_teachback: st.summaryTeachBack ? {
          matched_count: st.summaryTeachBack.matched_count,
          missed_facts: st.summaryTeachBack.missed_facts,
          all_passed: st.summaryTeachBack.all_passed
        } : null
      },
      anti_coercion_check: {
        coercion_or_bribe_reported: Boolean(st.coercionReported),
        status: st.coercionReported ? 'HOLD_GRO_ALERT' : 'FREE_CONSENT_CONFIRMED'
      },
      compliance_firewall_summary: firewall ? {
        overall_status: firewall.overall_status,
        pass_count: firewall.pass_count,
        warning_count: firewall.warning_count,
        fail_count: firewall.fail_count,
        total_checks: firewall.total_checks
      } : null,
      agent_flagged: Boolean(st.humanAgentNeeded || st.coercionReported || disbursalStatus === 'HOLD_FOR_HUMAN_AGENT'),
      human_agent_needed: Boolean(st.humanAgentNeeded || st.coercionReported || disbursalStatus === 'HOLD_FOR_HUMAN_AGENT'),
      escalation_reasons: st.escalationReasons || [],
      consent_timestamp: st.consentTimestamp,
      storage_disclaimer: 'Demo audit records are stored locally on the demo server (data/audit-records.json) with PII masked by default; optional Sarvam AI / Gemini voice & AI services process speech when configured.',
      disbursal_status: disbursalStatus,
      integrity_checksum: ''
    };

    baseRecord.integrity_checksum = typeof kfsLib.computeRecordChecksumSync === 'function'
      ? kfsLib.computeRecordChecksumSync(baseRecord)
      : kfs.data_integrity_hash;

    return baseRecord;
  }

  // ==========================================
  // JUDGE / LENDER INSPECTOR DRAWER
  // ==========================================
  function switchActiveKfsProfile(newKfsObj) {
    if (typeof kfsLib.setActiveKFS === 'function') {
      kfsLib.setActiveKFS(newKfsObj);
    }
    const updated = activeKfs();
    state.scenarioState = createFreshScenarioState();
    state.qaThread = [];
    state.qaInteractions = [];
    state.humanAgentNeeded = false;
    state.escalationReasons = [];
    state.coercionReported = false;
    state.coercionConfirmed = false;
    state.summaryTeachBack = null;
    state.summaryTeachBackAttempts = 0;
    state.customKfsError = null;
    logInspectorEvent('KFS_PROFILE_SWITCH', 'JudgeControl', {
      loan_id: updated.loan_id,
      borrower: updated.borrower_name,
      loan_amount: updated.loan_amount
    });
    renderScreen(state.currentScreen);
    renderInspector();
  }

  function renderInspector() {
    const content = document.getElementById('inspector-content');
    if (!content) return;
    const kfs = activeKfs();

    if (state.inspectorTab === 'raw-kfs') {
      const profiles = (typeof kfsLib.SAMPLE_KFS_PROFILES !== 'undefined' && kfsLib.SAMPLE_KFS_PROFILES) || [kfs];
      const summary = typeof kfsLib.calculateLoanSummary === 'function' ? kfsLib.calculateLoanSummary(kfs) : null;

      content.innerHTML = `
        <div class="inspector-pane">
          <div class="inspector-loan-switcher">
            <div class="inspector-pane-title"><i class="fa-solid fa-sliders"></i> Multi-Loan &amp; Effective APR Checker</div>
            <select id="inspector-loan-select" class="inspector-select" aria-label="Select KFS Loan Profile">
              ${profiles.map((p, i) => `
                <option value="${i}" ${p.loan_id === kfs.loan_id ? 'selected' : ''}>
                  ${escapeHtml(p.borrower_name)} — ${fmtRupees(p.loan_amount)} (${escapeHtml(p.loan_id)})
                </option>
              `).join('')}
              ${!profiles.some(p => p.loan_id === kfs.loan_id)
                ? `<option value="custom" selected>Custom Loaded — ${escapeHtml(kfs.borrower_name)} (${fmtRupees(kfs.loan_amount)})</option>`
                : ''}
            </select>

            ${summary ? `
              <div class="summary-kpi-row" style="grid-template-columns: repeat(2, 1fr);">
                <div class="summary-kpi-pill">
                  <span>Total Repayable</span>
                  <strong>${fmtRupees(summary.total_repayable)}</strong>
                </div>
                <div class="summary-kpi-pill">
                  <span>Total Credit Cost</span>
                  <strong>${fmtRupees(summary.total_credit_cost)}</strong>
                </div>
                <div class="summary-kpi-pill">
                  <span>Printed / Nominal Rate</span>
                  <strong>${escapeHtml(summary.annual_percentage_rate)}</strong>
                </div>
                <div class="summary-kpi-pill">
                  <span>True RBI APR (IRR)</span>
                  <strong style="color: ${summary.apr_mismatch_warning ? '#fbbf24' : '#34d399'};">${escapeHtml(summary.effective_apr_formatted)}</strong>
                </div>
              </div>
              ${summary.apr_mismatch_warning ? `
                <div class="inspector-apr-warning" id="inspector-apr-warning">
                  <i class="fa-solid fa-triangle-exclamation"></i>
                  <span><strong>APR Mismatch Warning:</strong> ${escapeHtml(summary.apr_mismatch_message)}</span>
                </div>
              ` : ''}
              ${summary.amortisation_summary ? `
                <details id="inspector-annex-c-details">
                  <summary style="cursor:pointer; font-size:11px; color:#34d399; font-weight:700;">Annex C Amortisation Summary (${summary.amortisation_summary.total_installments} Installments · ${escapeHtml(summary.amortisation_summary.interest_type)})</summary>
                  <div class="text-xs" style="margin-top:6px; color:#cbd5e1; line-height:1.5;" id="inspector-annex-c-body">
                    ${summary.amortisation_summary.first_installment ? `<div><strong>#1:</strong> Prin ${fmtRupees(summary.amortisation_summary.first_installment.principal_component)} · Int ${fmtRupees(summary.amortisation_summary.first_installment.interest_component)} · Bal ${fmtRupees(summary.amortisation_summary.first_installment.closing_principal)}</div>` : ''}
                    ${summary.amortisation_summary.midpoint_installment ? `<div><strong>#${summary.amortisation_summary.midpoint_installment.installment}:</strong> Prin ${fmtRupees(summary.amortisation_summary.midpoint_installment.principal_component)} · Int ${fmtRupees(summary.amortisation_summary.midpoint_installment.interest_component)} · Bal ${fmtRupees(summary.amortisation_summary.midpoint_installment.closing_principal)}</div>` : ''}
                    ${summary.amortisation_summary.final_installment ? `<div><strong>#${summary.amortisation_summary.final_installment.installment}:</strong> Prin ${fmtRupees(summary.amortisation_summary.final_installment.principal_component)} · Int ${fmtRupees(summary.amortisation_summary.final_installment.interest_component)} · Bal ${fmtRupees(summary.amortisation_summary.final_installment.closing_principal)}</div>` : ''}
                  </div>
                </details>
              ` : ''}
            ` : ''}

            <details>
              <summary style="cursor:pointer; font-size:11px; color:#93c5fd; font-weight:700;">Load Custom KFS JSON</summary>
              <div style="margin-top:6px; display:flex; flex-direction:column; gap:6px;">
                <textarea id="custom-kfs-textarea" class="inspector-textarea">${escapeHtml(JSON.stringify(kfs, null, 2))}</textarea>
                ${state.customKfsError ? `<div class="text-xs text-danger">${escapeHtml(state.customKfsError)}</div>` : ''}
                <button type="button" id="apply-custom-kfs-btn" class="btn btn-primary btn-xs">Apply Custom KFS JSON</button>
              </div>
            </details>
          </div>

          <div class="inspector-pane-title"><i class="fa-solid fa-database"></i> Verified Deterministic Lender KFS JSON</div>
          <p class="text-xs text-muted mb-2">Immutable single-source-of-truth for all spoken and on-screen figures.</p>
          <pre class="json-code-box"><code>${escapeHtml(JSON.stringify(kfs, null, 2))}</code></pre>
        </div>
      `;

      const selectEl = content.querySelector('#inspector-loan-select');
      if (selectEl) {
        selectEl.addEventListener('change', () => {
          const idx = parseInt(selectEl.value, 10);
          if (!Number.isNaN(idx) && profiles[idx]) {
            switchActiveKfsProfile(profiles[idx]);
          }
        });
      }

      const applyCustomBtn = content.querySelector('#apply-custom-kfs-btn');
      const customArea = content.querySelector('#custom-kfs-textarea');
      if (applyCustomBtn && customArea) {
        applyCustomBtn.addEventListener('click', () => {
          try {
            const parsed = JSON.parse(customArea.value);
            switchActiveKfsProfile(parsed);
          } catch (err) {
            state.customKfsError = err.message;
            renderInspector();
          }
        });
      }
    } else if (state.inspectorTab === 'rbi-firewall') {
      const firewall = typeof kfsLib.evaluateRbiComplianceFirewall === 'function'
        ? kfsLib.evaluateRbiComplianceFirewall(kfs)
        : null;
      content.innerHTML = `
        <div class="inspector-pane" id="inspector-firewall-pane">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:6px;">
            <div class="inspector-pane-title" style="margin-bottom:0;"><i class="fa-solid fa-shield-halved"></i> 12-Point RBI Compliance Firewall</div>
            ${!isStaticHostingMode() ? `
              <button type="button" id="inspector-upload-kfs-btn" class="btn btn-outline btn-xs">
                <i class="fa-solid fa-camera"></i> Upload / Scan KFS Paper
              </button>
              <input type="file" id="inspector-kfs-file-input" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" hidden>
            ` : `<a class="btn btn-outline btn-xs" href="https://kfs-vaani-production.up.railway.app" target="_blank" rel="noopener">Scan Paper on Live Server</a>`}
          </div>
          ${state.kfsScanStatus ? `<div class="text-xs" style="color:#93c5fd; margin-bottom:6px;">${escapeHtml(state.kfsScanStatus)}</div>` : ''}
          ${firewall ? `
            <div class="firewall-summary-bar">
              <span>Overall: <strong class="firewall-badge ${firewall.overall_status.toLowerCase()}">${firewall.overall_status}</strong></span>
              <span style="color:#34d399;">PASS: ${firewall.pass_count}</span>
              <span style="color:#fbbf24;">WARN: ${firewall.warning_count}</span>
              <span style="color:#f87171;">FAIL: ${firewall.fail_count}</span>
            </div>
            <div class="firewall-list">
              ${firewall.checks.map(chk => `
                <div class="firewall-row">
                  <div class="firewall-row-top">
                    <span>${escapeHtml(chk.title)} <span style="color:#94a3b8; font-weight:500;">(${escapeHtml(chk.rule_code)})</span></span>
                    <span class="firewall-badge ${chk.status.toLowerCase()}">${chk.status}</span>
                  </div>
                  <div style="color:#cbd5e1;">${escapeHtml(chk.detail)}</div>
                </div>
              `).join('')}
            </div>
          ` : '<div class="text-xs text-muted">Firewall helper unavailable.</div>'}
        </div>
      `;

      const insUploadBtn = content.querySelector('#inspector-upload-kfs-btn');
      const insFileInput = content.querySelector('#inspector-kfs-file-input');
      if (insUploadBtn && insFileInput) {
        insUploadBtn.addEventListener('click', () => insFileInput.click());
        insFileInput.addEventListener('change', () => {
          if (insFileInput.files && insFileInput.files[0]) {
            uploadKfsDocument(insFileInput.files[0]);
          }
        });
      }
    } else if (state.inspectorTab === 'events') {
      content.innerHTML = `
        <div class="inspector-pane">
          <div class="inspector-pane-title"><i class="fa-solid fa-list-timeline"></i> Real-Time Intent &amp; Function Execution Trail</div>
          <div class="event-stream">
            ${state.auditLogs.map(log => `
              <div class="event-row">
                <span class="event-time">${escapeHtml(log.timestamp)}</span>
                <span class="event-type">${escapeHtml(log.type)}</span>
                <span class="event-details">${escapeHtml(JSON.stringify(log.details))}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else if (state.inspectorTab === 'record') {
      const rec = buildFinalRecord();
      content.innerHTML = `
        <div class="inspector-pane">
          <div class="inspector-pane-title"><i class="fa-solid fa-file-invoice"></i> Dynamic Acknowledgement Record (Live State)</div>
          <pre class="json-code-box"><code>${escapeHtml(JSON.stringify(rec, null, 2))}</code></pre>
        </div>
      `;
    } else if (state.inspectorTab === 'diagnostics') {
      const diag = AudioEngine.getDiagnostics();
      const recDiag = VoiceInputEngine.getStatus();
      content.innerHTML = `
        <div class="inspector-pane">
          <div class="inspector-pane-title"><i class="fa-solid fa-microchip"></i> Voice &amp; Backend Diagnostics</div>
          <div class="diag-grid">
            <div class="diag-item">
              <span class="diag-label">Agent Backend Mode:</span>
              <span class="diag-val font-bold text-info">${escapeHtml(state.agentMode)}</span>
            </div>
            <div class="diag-item">
              <span class="diag-label">SpeechSynthesis Supported:</span>
              <span class="diag-val font-bold ${diag.speechSynthesisSupported ? 'text-success' : 'text-danger'}">${diag.speechSynthesisSupported}</span>
            </div>
            <div class="diag-item">
              <span class="diag-label">Shared Audio Unlocked:</span>
              <span class="diag-val font-bold ${diag.sharedAudioUnlocked ? 'text-success' : 'text-warning'}">${diag.sharedAudioUnlocked}</span>
            </div>
            <div class="diag-item">
              <span class="diag-label">SpeechRecognition / MediaRecorder:</span>
              <span class="diag-val font-bold ${recDiag.isSupported ? 'text-success' : 'text-danger'}">${recDiag.speechRecAvailable} / ${recDiag.mediaRecorderAvailable}</span>
            </div>
            <div class="diag-item">
              <span class="diag-label">Mute Audio / Secure Context:</span>
              <span class="diag-val font-bold">${diag.isMuted ? 'Muted' : 'Unmuted'} / ${recDiag.isSecureContext}</span>
            </div>
          </div>
          <div class="mt-2 text-xs text-muted">
            Installed Languages (${diag.totalVoicesInstalled} voices): ${escapeHtml(diag.installedLanguages.slice(0, 15).join(', '))}
          </div>
        </div>
      `;
    } else if (state.inspectorTab === 'lender-roi') {
      const monthlyLoans = 3500;
      const saasFeeMonthly = 50000;
      const sessionFee = 15;
      const enterpriseSessionFee = 10;
      const manualCallCost = 85;
      const cogsPerSession = 2;
      const kfsVaaniMonthlySpend = saasFeeMonthly + (monthlyLoans * sessionFee);
      const manualMonthlySpend = monthlyLoans * manualCallCost;
      const monthlyNetSavings = manualMonthlySpend - kfsVaaniMonthlySpend;
      const netSavingsPerLoanMin = manualCallCost - sessionFee;
      const netSavingsPerLoanMax = manualCallCost - enterpriseSessionFee;
      const monthlyCogs = monthlyLoans * cogsPerSession;
      const grossMarginPct = (((kfsVaaniMonthlySpend - monthlyCogs) / kfsVaaniMonthlySpend) * 100).toFixed(1);
      const isEscalated = Boolean(state.humanAgentNeeded || state.coercionReported);

      content.innerHTML = `
        <div class="inspector-pane" id="inspector-roi-pane">
          <div class="inspector-pane-title"><i class="fa-solid fa-indian-rupee-sign"></i> Embedded B2B (Model C) Unit Economics</div>
          <p class="text-xs text-muted mb-2"><strong>₹0 consumer CAC · 0% DLG credit risk.</strong> Embedded SaaS (₹50k/mo) + ₹15/session (Enterprise ₹10/session) replaces ~₹85 manual tele-calling for mid-size NBFCs (3,500 loans/mo baseline).</p>
          <div class="roi-grid">
            <div class="roi-card">
              <span>Model C Pricing</span>
              <strong style="color:#38bdf8;">${fmtRupees(saasFeeMonthly)}/mo + ₹${sessionFee}/sess (Ent ₹${enterpriseSessionFee})</strong>
            </div>
            <div class="roi-card">
              <span>Manual Tele-Caller Cost</span>
              <strong style="color:#fbbf24;">${fmtRupees(manualCallCost)} / loan</strong>
            </div>
            <div class="roi-card">
              <span>Variable Savings / Loan</span>
              <strong>${fmtRupees(netSavingsPerLoanMin)}–${fmtRupees(netSavingsPerLoanMax)}</strong>
            </div>
            <div class="roi-card">
              <span>3,500 Loans/Mo NBFC Savings</span>
              <strong>${fmtRupees(monthlyNetSavings)}/mo</strong>
            </div>
            <div class="roi-card">
              <span>Deterministic/TTS COGS &amp; Margin</span>
              <strong style="color:#34d399;">~₹${cogsPerSession.toFixed(2)}/sess (~${grossMarginPct}% GM)</strong>
            </div>
            <div class="roi-card">
              <span>Current Session Triage</span>
              <strong style="color:${isEscalated ? '#fbbf24' : '#34d399'};">${isEscalated ? 'Human / GRO Hold' : 'Straight-Through'}</strong>
            </div>
          </div>
          <div class="text-xs text-muted">
            <strong>Phase 2 Expansion:</strong> RBI-Compliant Voice Collections (MFI 9 AM–6 PM DOR.MCS.REC.281 §91(2) / General 8 AM–7 PM) on identical voice infra. Cloud target: India (<code>ap-south-1</code>) + CERT-In VAPT + CIMS DLA readiness.
          </div>
        </div>
      `;
    }
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initApp);
    } else {
      initApp();
    }
  }

  const exportedApp = {
    state: state,
    goToScreen: goToScreen,
    buildFinalRecord: buildFinalRecord,
    computeDisbursalStatus: computeDisbursalStatus,
    clearCoercionFlag: clearCoercionFlag,
    switchActiveKfsProfile: switchActiveKfsProfile,
    logInspectorEvent: logInspectorEvent
  };

  if (typeof window !== 'undefined') {
    window.KFSVaaniApp = exportedApp;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportedApp;
  }
})(typeof window !== 'undefined' ? window : globalThis);
