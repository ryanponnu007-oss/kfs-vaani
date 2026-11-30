/**
 * KFS Vaani - Main Application Logic & State Machine
 * Fully implements Screen 1 to Screen 5, strict guardrails,
 * non-blocking error recovery, and Judge / Lender Inspector drawer.
 */

(function() {
  'use strict';

  // Application State
  const state = {
    currentScreen: 1,
    selectedLang: 'ml', // Default priority: Malayalam
    consentGiven: false,
    consentTimestamp: null,
    sessionId: generateSessionId(),
    replaysTriggered: 0,
    qaInteractions: [],
    scenarioState: {
      currentQuestion: 1, // 1 or 2
      q1: { attempts: 0, passed: false, selectedAnswer: null },
      q2: { attempts: 0, passed: false, selectedAnswer: null }
    },
    humanAgentNeeded: false,
    escalationReasons: [],
    auditLogs: [],
    inspectorTab: 'raw-kfs',
    isInspectorOpen: false,
    audioPlaying: false,
    liveCaptionText: ''
  };

  function generateSessionId() {
    const rand = Math.floor(1000 + Math.random() * 9000);
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `KFS-VNI-${dateStr}-${rand}`;
  }

  // Log an event to the Judge / Lender Inspector in real-time
  function logInspectorEvent(type, handler, details) {
    const logEntry = {
      timestamp: new Date().toLocaleTimeString('en-IN', { hour12: false }) + '.' + String(new Date().getMilliseconds()).padStart(3, '0'),
      type: type,
      handler: handler,
      details: details
    };
    state.auditLogs.unshift(logEntry);
    if (state.auditLogs.length > 50) state.auditLogs.pop();
    renderInspector();
  }
  if (typeof window !== 'undefined') {
    window.logInspectorEvent = logInspectorEvent;
  }

  // Get current translation strings
  function t() {
    return window.TRANSLATIONS[state.selectedLang] || window.TRANSLATIONS.en;
  }

  // Initialize App
  function initApp() {
    AudioEngine.init();
    VoiceInputEngine.init();

    AudioEngine.setCaptionCallback(function(text, isSpeaking, charIndex) {
      state.audioPlaying = isSpeaking;
      state.liveCaptionText = text;
      updateLiveCaptionUI(text, isSpeaking);
    });

    logInspectorEvent("SYSTEM_INIT", "CoreBootstrap", {
      verified_kfs_loan_id: LENDER_KFS_DATA.loan_id,
      net_disbursed: LENDER_KFS_DATA.net_disbursed,
      session_id: state.sessionId,
      default_lang: state.selectedLang
    });

    bindGlobalEvents();
    renderScreen(1);
    renderInspector();
  }

  // Bind Global UI Events
  function bindGlobalEvents() {
    // Inspector drawer toggle
    const toggleBtn = document.getElementById('toggle-inspector-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        state.isInspectorOpen = !state.isInspectorOpen;
        const drawer = document.getElementById('inspector-drawer');
        if (drawer) {
          drawer.classList.toggle('open', state.isInspectorOpen);
        }
      });
    }

    // Inspector tabs
    document.querySelectorAll('.inspector-tab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        document.querySelectorAll('.inspector-tab-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.inspectorTab = btn.getAttribute('data-tab');
        renderInspector();
      });
    });

    // Inspector jump buttons
    document.querySelectorAll('.jump-screen-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = parseInt(btn.getAttribute('data-screen'), 10);
        if (target === 1 || state.consentGiven || confirm("Jump to Screen " + target + " (Bypassing consent check for judge evaluation)?")) {
          if (!state.consentGiven) {
            state.consentGiven = true;
            state.consentTimestamp = new Date().toISOString();
          }
          logInspectorEvent("DEBUG_JUMP", "JudgeControl", { targetScreen: target });
          goToScreen(target);
        }
      });
    });

    // Global Mute Toggle
    const muteCheckbox = document.getElementById('global-mute-toggle');
    if (muteCheckbox) {
      muteCheckbox.addEventListener('change', (e) => {
        AudioEngine.setMuted(e.target.checked);
        logInspectorEvent("AUDIO_SETTING", "AudioEngine", { muted: e.target.checked });
      });
    }
  }

  // Render Live Captions and Wave Animation
  function updateLiveCaptionUI(text, isSpeaking) {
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
      badgeEl.textContent = isSpeaking ? (t().s2_audio_playing || "Speaking...") : (t().s2_audio_ended || "Ready");
      badgeEl.className = 'status-pill ' + (isSpeaking ? 'active' : 'idle');
    }
  }

  // Screen Transition Navigator
  function goToScreen(screenNumber) {
    AudioEngine.stop();
    VoiceInputEngine.stop();
    state.currentScreen = screenNumber;
    updateGlobalHeader(screenNumber);
    renderScreen(screenNumber);
    renderInspector();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Main Screen Renderer
  function renderScreen(screenNumber) {
    const container = document.getElementById('screen-container');
    if (!container) return;

    // Update screen progress indicator & global header
    updateGlobalHeader(screenNumber);

    switch(screenNumber) {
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

    // 1. Update top-right screen badge
    const screenBadge = document.getElementById('header-screen-badge');
    if (screenBadge) {
      screenBadge.textContent = `${cur.screen_badge} ${screenNum}/5`;
    }

    // 2. Update brand title & subtitle
    const brandTitle = document.querySelector('.brand-title');
    const brandSub = document.querySelector('.brand-sub');
    if (brandTitle) brandTitle.textContent = cur.app_title;
    if (brandSub) brandSub.textContent = cur.app_subtitle;

    // 3. Update flow progress bar steps
    const stepNames = cur.flow_step_names || ["Consent", "KFS Summary", "Voice Q&A", "Scenario", "Record"];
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

    // 4. Update font family
    if (cur.font_family) {
      document.body.style.fontFamily = cur.font_family;
    }
  }

  function updateProgressIndicator(activeScreen) {
    updateGlobalHeader(activeScreen);
  }

  // ==========================================
  // SCREEN 1: Language & Consent
  // ==========================================
  function renderScreen1(container) {
    const cur = t();
    container.innerHTML = `
      <div class="screen-card fade-in">
        <div class="kfs-badge-row">
          <span class="badge badge-primary"><i class="fa-solid fa-shield-check"></i> ${cur.rbi_compliant_badge || 'RBI Digital Lending Compliant'}</span>
          <span class="badge badge-warning"><i class="fa-solid fa-flask"></i> ${cur.sample_data_badge || 'Sample Demo Data'}</span>
        </div>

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
              <div class="font-bold">${LENDER_KFS_DATA.borrower_name}</div>
            </div>
            <div class="text-right">
              <div class="text-xs text-muted">${cur.loan_ref_label || 'LOAN REF'}</div>
              <div class="font-mono text-sm">${LENDER_KFS_DATA.loan_id}</div>
            </div>
          </div>
          <div class="borrower-footer">
            <span><i class="fa-solid fa-building-columns"></i> ${LENDER_KFS_DATA.lender_name}</span>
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
          <label class="toggle-control">
            <input type="checkbox" id="consent-checkbox" ${state.consentGiven ? 'checked' : ''}>
            <span class="toggle-slider"></span>
            <span class="toggle-label font-bold">${cur.consent_toggle_label || 'I Agree & Give Audio Consent'}</span>
          </label>
        </div>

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

    // Screen 1 Event Handlers
    container.querySelectorAll('.lang-card').forEach(card => {
      card.addEventListener('click', () => {
        const chosen = card.getAttribute('data-lang');
        state.selectedLang = chosen;
        AudioEngine.playTone('click');
        logInspectorEvent("LANGUAGE_CHANGE", "UserSelection", { language: chosen });
        updateGlobalHeader(1);
        renderScreen1(container);
      });
    });

    const consentCheck = container.querySelector('#consent-checkbox');
    const startBtn = container.querySelector('#start-btn');
    if (consentCheck) {
      consentCheck.addEventListener('change', (e) => {
        state.consentGiven = e.target.checked;
        state.consentTimestamp = state.consentGiven ? new Date().toISOString() : null;
        if (startBtn) startBtn.disabled = !state.consentGiven;
        const box = container.querySelector('.consent-box');
        if (box) box.classList.toggle('consented', state.consentGiven);

        AudioEngine.playTone(state.consentGiven ? 'success' : 'alert');
        logInspectorEvent("CONSENT_TOGGLE", "ConsentHandler", {
          consentGiven: state.consentGiven,
          timestamp: state.consentTimestamp
        });
      });
    }

    if (startBtn) {
      startBtn.addEventListener('click', () => {
        if (!state.consentGiven) return;
        AudioEngine.playTone('start');
        logInspectorEvent("FLOW_TRANSITION", "ScreenRouter", { from: 1, to: 2 });
        goToScreen(2);
      });
    }
  }

  // ==========================================
  // SCREEN 2: Spoken KFS Summary
  // ==========================================
  function renderScreen2(container) {
    const cur = t();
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
            ${cur.s2_tts_script}
          </div>
        </div>

        <!-- 4 BOLD HIGH-CONTRAST CARDS (MANDATED) -->
        <div class="kfs-core-grid">
          <!-- Card 1: Loan Amount -->
          <div class="kfs-num-card kfs-card-primary" id="kfs-card-loan">
            <div class="kfs-card-icon"><i class="fa-solid fa-sack-dollar"></i></div>
            <div class="kfs-card-label">${cur.s2_card_loan_amount_label}</div>
            <div class="kfs-card-value">${formatRupees(LENDER_KFS_DATA.loan_amount)}</div>
            <div class="kfs-card-sub">${cur.s2_card_loan_amount_sub}</div>
          </div>

          <!-- Card 2: Processing Fee -->
          <div class="kfs-num-card kfs-card-warning" id="kfs-card-fee">
            <div class="kfs-card-icon"><i class="fa-solid fa-receipt"></i></div>
            <div class="kfs-card-label">${cur.s2_card_fee_label}</div>
            <div class="kfs-card-value text-warning">${formatRupees(LENDER_KFS_DATA.processing_fee)}</div>
            <div class="kfs-card-sub">${cur.s2_card_fee_sub}</div>
          </div>

          <!-- Card 3: Cash in Bank (Net Disbursed) -->
          <div class="kfs-num-card kfs-card-success kfs-card-featured" id="kfs-card-net">
            <div class="featured-tag"><i class="fa-solid fa-arrow-down-to-line"></i> ${cur.in_hand_cash_tag || 'IN-HAND CASH'}</div>
            <div class="kfs-card-icon"><i class="fa-solid fa-building-columns"></i></div>
            <div class="kfs-card-label">${cur.s2_card_net_label}</div>
            <div class="kfs-card-value text-success">${formatRupees(LENDER_KFS_DATA.net_disbursed)}</div>
            <div class="kfs-card-sub">${cur.s2_card_net_sub}</div>
          </div>

          <!-- Card 4: Monthly EMI -->
          <div class="kfs-num-card kfs-card-info" id="kfs-card-emi">
            <div class="kfs-card-icon"><i class="fa-solid fa-calendar-check"></i></div>
            <div class="kfs-card-label">${cur.s2_card_emi_label}</div>
            <div class="kfs-card-value text-info">${formatRupees(LENDER_KFS_DATA.monthly_emi)}</div>
            <div class="kfs-card-sub">${cur.s2_card_emi_sub} (${LENDER_KFS_DATA.tenure_months} Mo)</div>
          </div>
        </div>

        <!-- Supplementary Guardrail Terms Bar -->
        <div class="supplementary-terms-row">
          <div class="term-pill">
            <span class="term-label">${cur.term_late_fee_label || 'Late Fee:'}</span>
            <span class="term-val">${formatRupees(LENDER_KFS_DATA.late_fee_per_day)}/day</span>
          </div>
          <div class="term-pill">
            <span class="term-label">${cur.term_cooling_off_label || 'Cooling-Off:'}</span>
            <span class="term-val">${LENDER_KFS_DATA.cooling_off_days} Days</span>
          </div>
          <div class="term-pill">
            <span class="term-label">${cur.term_foreclosure_label || 'Foreclosure:'}</span>
            <span class="term-val">${formatRupees(LENDER_KFS_DATA.foreclosure_charge)} (Zero)</span>
          </div>
        </div>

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

    // Speak automatically on load
    playKfsSummaryTTS();

    // Card Tap-to-Speak listeners
    const cardLoan = container.querySelector('#kfs-card-loan');
    if (cardLoan) {
      cardLoan.style.cursor = 'pointer';
      cardLoan.title = 'Tap to speak';
      cardLoan.addEventListener('click', () => {
        logInspectorEvent("CARD_TAP_TTS", "AudioEngine", { card: "loan_amount" });
        AudioEngine.speak(cur.card_loan_tts || cur.s2_card_loan_amount_label, cur.lang_code);
      });
    }

    const cardFee = container.querySelector('#kfs-card-fee');
    if (cardFee) {
      cardFee.style.cursor = 'pointer';
      cardFee.title = 'Tap to speak';
      cardFee.addEventListener('click', () => {
        logInspectorEvent("CARD_TAP_TTS", "AudioEngine", { card: "processing_fee" });
        AudioEngine.speak(cur.card_fee_tts || cur.s2_card_fee_label, cur.lang_code);
      });
    }

    const cardNet = container.querySelector('#kfs-card-net');
    if (cardNet) {
      cardNet.style.cursor = 'pointer';
      cardNet.title = 'Tap to speak';
      cardNet.addEventListener('click', () => {
        logInspectorEvent("CARD_TAP_TTS", "AudioEngine", { card: "net_disbursed" });
        AudioEngine.speak(cur.card_net_tts || cur.s2_card_net_label, cur.lang_code);
      });
    }

    const cardEmi = container.querySelector('#kfs-card-emi');
    if (cardEmi) {
      cardEmi.style.cursor = 'pointer';
      cardEmi.title = 'Tap to speak';
      cardEmi.addEventListener('click', () => {
        logInspectorEvent("CARD_TAP_TTS", "AudioEngine", { card: "monthly_emi" });
        AudioEngine.speak(cur.card_emi_tts || cur.s2_card_emi_label, cur.lang_code);
      });
    }

    container.querySelectorAll('.term-pill').forEach((pill, idx) => {
      pill.style.cursor = 'pointer';
      pill.title = 'Tap to speak';
      pill.addEventListener('click', () => {
        if (idx === 0) {
          logInspectorEvent("CARD_TAP_TTS", "AudioEngine", { card: "late_fee" });
          AudioEngine.speak(cur.card_late_tts, cur.lang_code);
        } else if (idx === 1) {
          logInspectorEvent("CARD_TAP_TTS", "AudioEngine", { card: "cooling_off" });
          AudioEngine.speak(cur.card_cooling_tts, cur.lang_code);
        } else if (idx === 2) {
          logInspectorEvent("CARD_TAP_TTS", "AudioEngine", { card: "foreclosure" });
          AudioEngine.speak(cur.card_foreclosure_tts, cur.lang_code);
        }
      });
    });

    // Event listeners
    const replayBtn = container.querySelector('#replay-s2-btn');
    if (replayBtn) {
      replayBtn.addEventListener('click', () => {
        state.replaysTriggered++;
        logInspectorEvent("TTS_REPLAY", "AudioEngine", {
          screen: 2,
          replaysTotal: state.replaysTriggered
        });
        playKfsSummaryTTS();
      });
    }

    const backBtn = container.querySelector('#s2-back-btn');
    if (backBtn) {
      backBtn.addEventListener('click', () => goToScreen(1));
    }

    const continueBtn = container.querySelector('#s2-continue-btn');
    if (continueBtn) {
      continueBtn.addEventListener('click', () => {
        logInspectorEvent("FLOW_TRANSITION", "ScreenRouter", { from: 2, to: 3 });
        goToScreen(3);
      });
    }
  }

  function playKfsSummaryTTS() {
    const cur = t();
    logInspectorEvent("TTS_EXECUTION", "WebSpeechSynthesis", {
      text: cur.s2_tts_script,
      lang: cur.lang_code
    });
    AudioEngine.speak(cur.s2_tts_script, cur.lang_code);
  }

  // ==========================================
  // SCREEN 3: Voice Q&A & "What-If" Calculator
  // ==========================================
  function renderScreen3(container) {
    const cur = t();
    container.innerHTML = `
      <div class="screen-card fade-in">
        <h1 class="screen-title">${cur.s3_title}</h1>
        <p class="screen-subtitle">${cur.s3_subtitle}</p>

        <!-- Big Hold-to-Speak / Tap-to-Speak Mic Button -->
        <div class="voice-input-station">
          <button type="button" id="mic-speak-btn" class="mic-sphere-btn">
            <div class="mic-pulse-ring"></div>
            <i class="fa-solid fa-microphone text-white"></i>
          </button>
          <div id="mic-status-text" class="mic-status-label">${cur.tap_to_speak}</div>
          <div id="live-user-transcript" class="user-live-transcript"></div>
        </div>

        <!-- Sample Question Chips for Silent Demo Testing -->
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

        <!-- Active Q&A Response Card Area -->
        <div id="qa-response-area" class="qa-response-container">
          <div class="qa-empty-placeholder">
            <i class="fa-solid fa-circle-question"></i>
            <p>${cur.qa_empty_placeholder || 'Speak or tap any question above to test the deterministic rule-based engine.'}</p>
          </div>
        </div>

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

    // Bind Mic interactions
    const micBtn = container.querySelector('#mic-speak-btn');
    const micStatus = container.querySelector('#mic-status-text');
    const transcriptEl = container.querySelector('#live-user-transcript');

    let isRecording = false;

    function handleStartListening() {
      if (isRecording) return;
      isRecording = true;
      micBtn.classList.add('recording');
      micStatus.textContent = cur.listening_label;
      transcriptEl.textContent = "...";
      AudioEngine.playTone('click');

      VoiceInputEngine.start(
        cur.lang_code,
        function onResult(data) {
          if (data.interim) {
            transcriptEl.textContent = `"${data.interim}"`;
          }
          if (data.final) {
            transcriptEl.textContent = `"${data.final}"`;
            handleQuestionSubmission(data.final);
            handleStopListening();
          }
        },
        function onStateChange(status, err) {
          if (status === 'stopped') {
            isRecording = false;
            micBtn.classList.remove('recording');
            micStatus.textContent = cur.tap_to_speak;
          } else if (status === 'unsupported' || status === 'error') {
            isRecording = false;
            micBtn.classList.remove('recording');
            micStatus.textContent = "Mic unavailable. Use question chips below.";
            logInspectorEvent("VOICE_INPUT_FALLBACK", "VoiceInputEngine", { status, err });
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

    // Support both Click-to-toggle and Hold-to-speak
    if (micBtn) {
      micBtn.addEventListener('click', () => {
        if (!isRecording) {
          handleStartListening();
        } else {
          handleStopListening();
        }
      });
    }

    // Sample question chips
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
        logInspectorEvent("FLOW_TRANSITION", "ScreenRouter", { from: 3, to: 4 });
        goToScreen(4);
      });
    }
  }

  // Handle Q&A Question Execution (Strict Rule: Zero LLM!)
  function handleQuestionSubmission(queryText) {
    const cur = t();
    const result = QAEngine.processQuery(queryText, state.selectedLang);

    // Track interaction
    state.qaInteractions.push({
      timestamp: new Date().toISOString(),
      query: queryText,
      handler: result.handler,
      matched_intent: result.matched_intent,
      is_escalation: result.is_escalation
    });

    if (result.is_escalation) {
      state.humanAgentNeeded = true;
      if (!state.escalationReasons.includes('OUT_OF_SCOPE_QUESTION')) {
        state.escalationReasons.push('OUT_OF_SCOPE_QUESTION');
      }
    }

    logInspectorEvent("RULE_INTENT_MATCH", result.handler, {
      raw_query: queryText,
      intent: result.matched_intent,
      is_escalation: result.is_escalation,
      calculation: result.calculation || null
    });

    // Render Response Card
    const responseArea = document.getElementById('qa-response-area');
    if (!responseArea) return;

    const isEsc = result.is_escalation;
    const cardClass = isEsc ? 'qa-result-card qa-result-escalation' : 'qa-result-card qa-result-success';

    responseArea.innerHTML = `
      <div class="${cardClass} fade-in">
        <div class="qa-result-header">
          <span class="qa-handler-badge"><i class="fa-solid ${result.icon}"></i> ${result.badge}</span>
          <button type="button" class="btn-voice-replay" id="replay-qa-speech" title="Replay Voice">
            <i class="fa-solid fa-volume-high"></i>
          </button>
        </div>
        <h3 class="qa-result-headline">${result.headline}</h3>
        <p class="qa-result-body">${result.display_text}</p>
        
        ${result.calculation ? `
          <div class="calc-breakdown-box">
            <div class="calc-step-label">Deterministic Formula:</div>
            <div class="calc-step-formula">${result.calculation.formula}</div>
          </div>
        ` : ''}

        ${isEsc ? `
          <div class="escalation-alert-banner">
            <i class="fa-solid fa-user-headset"></i>
            <div>
              <strong>Non-blocking Escalation Flagged</strong>
              <div class="text-xs">Relationship officer assigned for telephone follow-up. Disbursal continues.</div>
            </div>
          </div>
        ` : ''}
      </div>
    `;

    // Speak response
    AudioEngine.speak(result.spoken_text, cur.lang_code);

    const replayBtn = responseArea.querySelector('#replay-qa-speech');
    if (replayBtn) {
      replayBtn.addEventListener('click', () => {
        state.replaysTriggered++;
        AudioEngine.speak(result.spoken_text, cur.lang_code);
      });
    }

    renderInspector();
  }

  // ==========================================
  // SCREEN 4: Non-Blocking 2-Question Scenario Check
  // ==========================================
  function renderScreen4(container) {
    const cur = t();
    const qState = state.scenarioState;

    // Determine current active question
    const isQ1 = (qState.currentQuestion === 1);
    const activeData = isQ1 ? {
      title: cur.s4_q1_text,
      spokenTitle: cur.s4_q1_spoken || cur.s4_q1_text,
      options: [
        { id: 'opt_a', label: cur.s4_q1_opt_a, isCorrect: false },
        { id: 'opt_b', label: cur.s4_q1_opt_b, isCorrect: true },
        { id: 'opt_c', label: cur.s4_q1_opt_c, isCorrect: false }
      ],
      explanation: cur.s4_q1_explain,
      spokenExplanation: cur.s4_q1_explain_spoken || cur.s4_q1_explain,
      stateRef: qState.q1,
      qNum: 1
    } : {
      title: cur.s4_q2_text,
      spokenTitle: cur.s4_q2_spoken || cur.s4_q2_text,
      options: [
        { id: 'opt_a', label: cur.s4_q2_opt_a, isCorrect: false },
        { id: 'opt_b', label: cur.s4_q2_opt_b, isCorrect: false },
        { id: 'opt_c', label: cur.s4_q2_opt_c, isCorrect: true }
      ],
      explanation: cur.s4_q2_explain,
      spokenExplanation: cur.s4_q2_explain_spoken || cur.s4_q2_explain,
      stateRef: qState.q2,
      qNum: 2
    };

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

          <!-- Answer Options -->
          <div class="scenario-options-list">
            ${activeData.options.map(opt => `
              <button type="button" class="scenario-opt-btn" data-opt-id="${opt.id}" data-correct="${opt.isCorrect}">
                <div class="opt-indicator"><i class="fa-regular fa-circle"></i></div>
                <div class="opt-label">${opt.label}</div>
              </button>
            `).join('')}
          </div>

          <!-- Feedback & Explanation Area -->
          <div id="scenario-feedback-box" class="scenario-feedback-box"></div>
        </div>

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

    // Speak question aloud (using spokenTitle if available, otherwise title)
    AudioEngine.speak(activeData.spokenTitle || activeData.title, cur.lang_code);

    // Bind option click handlers
    const optionBtns = container.querySelectorAll('.scenario-opt-btn');
    const feedbackBox = container.querySelector('#scenario-feedback-box');
    const continueBtn = container.querySelector('#s4-continue-btn');

    optionBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const isCorrect = btn.getAttribute('data-correct') === 'true';
        const optId = btn.getAttribute('data-opt-id');

        activeData.stateRef.attempts++;
        activeData.stateRef.selectedAnswer = optId;

        // Visual selection state
        optionBtns.forEach(b => b.classList.remove('selected', 'correct-highlight', 'wrong-highlight'));
        btn.classList.add('selected');

        if (isCorrect) {
          activeData.stateRef.passed = true;
          btn.classList.add('correct-highlight');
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

          logInspectorEvent("SCENARIO_EVALUATION", "ScenarioCheckEngine", {
            question: activeData.qNum,
            attempt: activeData.stateRef.attempts,
            result: "PASS",
            agentEscalationNeeded: false
          });
        } else {
          // Missed attempt
          btn.classList.add('wrong-highlight');
          AudioEngine.playTone('alert');

          if (activeData.stateRef.attempts === 1) {
            // First miss: replay explanation once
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
            AudioEngine.speak(cur.s4_retry_notice + " " + (activeData.spokenExplanation || activeData.explanation), cur.lang_code);

            logInspectorEvent("SCENARIO_EVALUATION", "ScenarioCheckEngine", {
              question: activeData.qNum,
              attempt: 1,
              result: "MISS_ATTEMPT_1",
              action: "REPLAY_EXPLANATION"
            });
          } else {
            // Second miss: Non-blocking safety! Set agent_escalation: true and continue!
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
            continueBtn.disabled = false; // Never block!

            logInspectorEvent("SCENARIO_EVALUATION", "ScenarioCheckEngine", {
              question: activeData.qNum,
              attempt: activeData.stateRef.attempts,
              result: "MISS_ATTEMPT_2",
              action: "FLAG_HUMAN_AGENT_CONTINUE",
              human_agent_needed: true
            });
          }
        }

        renderInspector();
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
          logInspectorEvent("FLOW_TRANSITION", "ScreenRouter", { from: 4, to: 5 });
          goToScreen(5);
        }
      });
    }
  }

  // ==========================================
  // SCREEN 5: Acknowledgement Record
  // ==========================================
  function renderScreen5(container) {
    const cur = t();
    const finalRecord = buildFinalRecord();

    container.innerHTML = `
      <div class="screen-card fade-in">
        <div class="kfs-badge-row">
          <span class="badge badge-success"><i class="fa-solid fa-circle-check"></i> ${cur.verification_completed_badge || 'Verification Completed'}</span>
          <span class="badge badge-primary"><i class="fa-solid fa-fingerprint"></i> ${cur.ready_for_esign_badge || 'Ready for e-Sign'}</span>
        </div>

        <h1 class="screen-title">${cur.s5_title}</h1>
        <p class="screen-subtitle">${cur.s5_subtitle}</p>

        <div class="info-banner audit-banner">
          <i class="fa-solid fa-server"></i>
          <div>
            <strong>${cur.s5_simulated_notice}</strong>
            <div class="text-xs text-muted">Compliant with RBI digital lending guidelines for explicit verbal disclosure & consent capture.</div>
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
            <span class="ack-value font-bold">${finalRecord.borrower_name}</span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-language"></i> ${cur.s5_lang_used}:</span>
            <span class="ack-value font-bold text-primary">${finalRecord.language_used} (${finalRecord.language_code})</span>
          </div>

          <div class="ack-row">
            <span class="ack-label"><i class="fa-solid fa-list-check"></i> ${cur.s5_terms_covered}:</span>
            <span class="ack-value text-sm">${cur.s5_terms_list}</span>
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
            <span class="ack-label"><i class="fa-solid fa-lock"></i> Disbursal Status:</span>
            <span class="ack-value text-success font-bold"><i class="fa-solid fa-check"></i> ${cur.status_approved_for_esign || 'APPROVED_FOR_ESIGN'}</span>
          </div>
        </div>

        <!-- JSON Output Viewer with Copy Button -->
        <div class="json-viewer-section">
          <div class="json-header">
            <span><i class="fa-solid fa-code"></i> Structured Audit Payload (JSON)</span>
            <button type="button" id="copy-json-btn" class="btn btn-outline btn-xs">
              <i class="fa-regular fa-copy"></i> ${cur.copy_json_btn || 'Copy JSON'}
            </button>
          </div>
          <pre class="json-code-box"><code>${JSON.stringify(finalRecord, null, 2)}</code></pre>
        </div>

        <!-- Action Buttons -->
        <div class="final-actions-column">
          <button type="button" id="proceed-esign-btn" class="btn btn-success btn-block btn-lg">
            <i class="fa-solid fa-file-signature"></i>
            <span>${cur.s5_proceed_esign}</span>
          </button>
          <button type="button" id="restart-flow-btn" class="btn btn-outline btn-block">
            <i class="fa-solid fa-arrow-rotate-left"></i>
            <span>${cur.restart_flow_btn || 'Restart Demo Verification'}</span>
          </button>
        </div>
      </div>
    `;

    // Screen 5 Events
    const copyBtn = container.querySelector('#copy-json-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(JSON.stringify(finalRecord, null, 2))
          .then(() => {
            copyBtn.innerHTML = '<i class="fa-solid fa-check"></i> Copied!';
            AudioEngine.playTone('success');
            setTimeout(() => {
              copyBtn.innerHTML = '<i class="fa-regular fa-copy"></i> Copy JSON';
            }, 2000);
          })
          .catch(() => alert("Copied to clipboard."));
      });
    }

    const esignBtn = container.querySelector('#proceed-esign-btn');
    if (esignBtn) {
      esignBtn.addEventListener('click', () => {
        AudioEngine.playTone('success');
        alert("Simulated e-Sign Complete!\n\nPayload cryptographically paired with Aadhaar / e-Sign packet.\nLoan LN-2026-9921 marked ready for disbursal to SBI A/C ending 4921.");
        logInspectorEvent("ESIGN_HANDOFF", "LenderIntegrationBridge", {
          status: "SUCCESS",
          session_id: finalRecord.session_id,
          payload_hash: LENDER_KFS_DATA.data_integrity_hash
        });
      });
    }

    const restartBtn = container.querySelector('#restart-flow-btn');
    if (restartBtn) {
      restartBtn.addEventListener('click', () => {
        state.sessionId = generateSessionId();
        state.replaysTriggered = 0;
        state.qaInteractions = [];
        state.scenarioState = {
          currentQuestion: 1,
          q1: { attempts: 0, passed: false, selectedAnswer: null },
          q2: { attempts: 0, passed: false, selectedAnswer: null }
        };
        state.humanAgentNeeded = false;
        state.escalationReasons = [];
        goToScreen(1);
      });
    }
  }

  // Construct final immutable audit payload
  function buildFinalRecord() {
    const cur = t();
    return {
      session_id: state.sessionId,
      timestamp: new Date().toISOString(),
      borrower_id: "BRW-88421",
      borrower_name: LENDER_KFS_DATA.borrower_name,
      loan_id: LENDER_KFS_DATA.loan_id,
      language_used: cur.lang_name,
      language_code: cur.lang_code,
      terms_covered: {
        loan_amount: LENDER_KFS_DATA.loan_amount,
        processing_fee: LENDER_KFS_DATA.processing_fee,
        net_disbursed: LENDER_KFS_DATA.net_disbursed,
        monthly_emi: LENDER_KFS_DATA.monthly_emi,
        tenure_months: LENDER_KFS_DATA.tenure_months,
        late_fee_per_day: LENDER_KFS_DATA.late_fee_per_day,
        cooling_off_days: LENDER_KFS_DATA.cooling_off_days,
        foreclosure_charge: LENDER_KFS_DATA.foreclosure_charge
      },
      user_transcript: state.qaInteractions.map(i => ({
        timestamp: i.timestamp,
        query: i.query,
        handler: i.handler,
        intent: i.matched_intent,
        is_escalation: i.is_escalation
      })),
      replays_triggered: state.replaysTriggered,
      scenario_evaluation: {
        q1_cash_in_bank: state.scenarioState.q1,
        q2_late_fee: state.scenarioState.q2
      },
      agent_flagged: state.humanAgentNeeded,
      human_agent_needed: state.humanAgentNeeded,
      escalation_reasons: state.escalationReasons,
      consent_timestamp: state.consentTimestamp,
      storage_disclaimer: "Simulated lender-side storage (demo). No personal data kept by KFS Vaani.",
      disbursal_status: "PROCEED_TO_ESIGN",
      integrity_checksum: LENDER_KFS_DATA.data_integrity_hash
    };
  }

  // ==========================================
  // JUDGE / LENDER INSPECTOR DRAWER
  // ==========================================
  function renderInspector() {
    const content = document.getElementById('inspector-content');
    if (!content) return;

    if (state.inspectorTab === 'raw-kfs') {
      content.innerHTML = `
        <div class="inspector-pane">
          <div class="inspector-pane-title"><i class="fa-solid fa-database"></i> Verified Deterministic Lender KFS JSON</div>
          <p class="text-xs text-muted mb-2">Immutable single-source-of-truth for all spoken and on-screen figures.</p>
          <pre class="json-code-box"><code>${JSON.stringify(LENDER_KFS_DATA, null, 2)}</code></pre>
        </div>
      `;
    } else if (state.inspectorTab === 'events') {
      content.innerHTML = `
        <div class="inspector-pane">
          <div class="inspector-pane-title"><i class="fa-solid fa-list-timeline"></i> Real-Time Intent & Function Execution Trail</div>
          <div class="event-stream">
            ${state.auditLogs.map(log => `
              <div class="event-row">
                <span class="event-time">${log.timestamp}</span>
                <span class="event-type">${log.type}</span>
                <span class="event-handler">${log.handler}</span>
                <span class="event-details">${JSON.stringify(log.details)}</span>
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
          <pre class="json-code-box"><code>${JSON.stringify(rec, null, 2)}</code></pre>
        </div>
      `;
    } else if (state.inspectorTab === 'diagnostics') {
      const diag = AudioEngine.getDiagnostics();
      const recDiag = VoiceInputEngine.getStatus();
      content.innerHTML = `
        <div class="inspector-pane">
          <div class="inspector-pane-title"><i class="fa-solid fa-microchip"></i> Voice & Hardware Diagnostics</div>
          <div class="diag-grid">
            <div class="diag-item">
              <span class="diag-label">SpeechSynthesis Supported:</span>
              <span class="diag-val font-bold ${diag.speechSynthesisSupported ? 'text-success' : 'text-danger'}">${diag.speechSynthesisSupported}</span>
            </div>
            <div class="diag-item">
              <span class="diag-label">SpeechRecognition Supported:</span>
              <span class="diag-val font-bold ${recDiag.isSupported ? 'text-success' : 'text-danger'}">${recDiag.isSupported}</span>
            </div>
            <div class="diag-item">
              <span class="diag-label">System Voices Installed:</span>
              <span class="diag-val font-bold">${diag.totalVoicesInstalled}</span>
            </div>
            <div class="diag-item">
              <span class="diag-label">Mute Audio:</span>
              <span class="diag-val font-bold">${diag.isMuted ? 'Muted' : 'Unmuted'}</span>
            </div>
          </div>
          <div class="mt-2 text-xs text-muted">
            Installed Languages: ${diag.installedLanguages.slice(0, 15).join(', ')}...
          </div>
        </div>
      `;
    }
  }

  // Auto initialize on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }

  // Expose global for debugging if needed
  window.KFSVaaniApp = {
    state: state,
    goToScreen: goToScreen,
    buildFinalRecord: buildFinalRecord,
    logInspectorEvent: logInspectorEvent
  };

})();
