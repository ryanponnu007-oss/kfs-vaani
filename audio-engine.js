/**
 * KFS Vaani - Universal Cross-Device Audio Engine
 * Works across Desktop Chrome, Android Chrome, Samsung Internet, iPhone Safari, and macOS/Windows/Linux:
 * - Single reusable sharedAudio element unlocked on first user gesture (bypasses autoplay locks).
 * - Same-origin /api/tts proxy for regional & missing OS voices (no third-party CORS/tracking blocks).
 * - Never sends non-Latin script (ml, ta, hi) to an English Web Speech voice.
 * - 60ms delay after synth.cancel() + <=160-char sentence chunking to prevent Desktop Chrome hangs.
 */

const AudioEngine = (function() {
  let synth = null;
  let availableVoices = [];
  let currentUtterance = null;
  let sharedAudio = null;
  let audioUnlocked = false;
  let activeAudioSessionId = 0;
  let activeSpeakDelayTimer = null;
  let captionTimerId = null;
  let audioContext = null;
  let isMuted = false;
  let onCaptionUpdateCallback = null;
  let onSpeechEndCallback = null;

  const SILENT_WAV_DATA_URI = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

  function ensureSharedAudio() {
    if (sharedAudio || typeof Audio === 'undefined') return sharedAudio;
    sharedAudio = new Audio();
    sharedAudio.preload = 'auto';
    if (typeof sharedAudio.setAttribute === 'function') {
      sharedAudio.setAttribute('playsinline', '');
      sharedAudio.setAttribute('webkit-playsinline', '');
    }
    return sharedAudio;
  }

  // Initialize Web Speech Synthesis, reusable Audio(), and gesture unlock listener
  function init() {
    ensureSharedAudio();

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      synth = window.speechSynthesis;
      loadVoices();
      if (synth.onvoiceschanged !== undefined) {
        synth.onvoiceschanged = loadVoices;
      }
    }

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx && !audioContext) {
        audioContext = new AudioCtx();
      }
    } catch (e) {
      console.warn('Web Audio Context not initialized:', e);
    }

    if (typeof document !== 'undefined') {
      const firstGestureUnlock = () => {
        unlock();
        if (audioUnlocked) {
          document.removeEventListener('pointerdown', firstGestureUnlock);
          document.removeEventListener('touchstart', firstGestureUnlock);
          document.removeEventListener('click', firstGestureUnlock);
        }
      };
      document.addEventListener('pointerdown', firstGestureUnlock, { passive: true });
      document.addEventListener('touchstart', firstGestureUnlock, { passive: true });
      document.addEventListener('click', firstGestureUnlock, { passive: true });
    }
  }

  /**
   * Unlock AudioContext and reusable sharedAudio element on first user tap/click
   * so async /api/agent replies and multi-chunk audio never hit autoplay restrictions.
   */
  function unlock() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!audioContext && AudioCtx) {
        audioContext = new AudioCtx();
      }
      if (audioContext && audioContext.state === 'suspended') {
        audioContext.resume().catch(() => {});
      }
    } catch (_) {}

    if (audioUnlocked) return;
    const audio = ensureSharedAudio();
    if (!audio) return;

    // Do not interrupt if real speech audio is already playing
    if (!audio.paused && audio.src && !audio.src.startsWith('data:audio/wav')) {
      audioUnlocked = true;
      return;
    }

    try {
      const lockSession = activeAudioSessionId;
      audio.muted = true;
      audio.src = SILENT_WAV_DATA_URI;
      const p = audio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          audioUnlocked = true;
          if (lockSession === activeAudioSessionId && audio.src && audio.src.startsWith('data:audio/wav')) {
            audio.pause();
            audio.currentTime = 0;
            audio.muted = false;
          } else if (audio.muted) {
            audio.muted = false;
          }
        }).catch(() => {
          if (lockSession === activeAudioSessionId) {
            audio.muted = false;
          }
        });
      } else {
        audio.muted = false;
        audioUnlocked = true;
      }
    } catch (_) {
      audio.muted = false;
    }
  }

  function loadVoices() {
    if (!synth) return [];
    availableVoices = synth.getVoices() || [];
    return availableVoices;
  }

  /**
   * Find best matching voice for language code
   */
  function findVoiceForLang(langCode) {
    if (!availableVoices.length) loadVoices();
    if (!availableVoices.length) return null;

    const prefix = (langCode || 'en').split('-')[0].toLowerCase();

    // 1. Direct match on full code (e.g., 'ta-IN', 'ml-IN', 'hi-IN')
    let match = availableVoices.find(v => (v.lang || '').toLowerCase() === langCode.toLowerCase());
    if (match) return { voice: match, isNative: true };

    // 2. Precise prefix match on language tag (e.g. 'ta-IN' for prefix 'ta')
    match = availableVoices.find(v => {
      const vl = (v.lang || '').toLowerCase();
      return vl === prefix || vl.startsWith(prefix + '-') || vl.startsWith(prefix + '_');
    });
    if (match) return { voice: match, isNative: true };

    // 3. Match explicit full language name in voice name
    const langNames = {
      ta: ['tamil'],
      ml: ['malayalam'],
      hi: ['hindi'],
      en: ['english']
    };
    const keywords = langNames[prefix] || [];
    if (keywords.length) {
      match = availableVoices.find(v => {
        const vn = (v.name || '').toLowerCase();
        return keywords.some(k => vn.includes(k));
      });
      if (match) return { voice: match, isNative: true };
    }

    // 4. Fallback to Indian English or English (marked strictly isNative: false!)
    const inEn = availableVoices.find(v => (v.lang || '').toLowerCase().includes('en-in') || (v.name || '').toLowerCase().includes('india'));
    if (inEn) return { voice: inEn, isNative: false };

    return { voice: availableVoices[0], isNative: false };
  }

  /**
   * Check if native regional voice exists in system.
   * Guardrail: Never match 2-letter codes like 'ta' as substrings in voice names (e.g. "United States").
   */
  function hasNativeVoiceFor(langCode) {
    const voices = availableVoices.length ? availableVoices : loadVoices();
    const prefix = (langCode || 'en').split('-')[0].toLowerCase();

    const langNames = {
      ta: ['tamil'],
      ml: ['malayalam'],
      hi: ['hindi'],
      en: ['english']
    };
    const keywords = langNames[prefix] || [];

    return voices.some(v => {
      const vLang = (v.lang || '').toLowerCase();
      const vName = (v.name || '').toLowerCase();

      const langMatch = vLang === prefix ||
                        vLang.startsWith(prefix + '-') ||
                        vLang.startsWith(prefix + '_');

      const nameMatch = keywords.some(k => vName.includes(k));
      return langMatch || nameMatch;
    });
  }

  /**
   * Splits a long text string cleanly into <= maxLen chunks on sentence/punctuation/word boundaries
   */
  function splitIntoTtsChunks(text, maxLen = 150) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    if (clean.length <= maxLen) return [clean];

    function splitByBoundary(str, regex) {
      const raw = str.split(regex);
      const out = [];
      for (let i = 0; i < raw.length; i += 2) {
        const piece = ((raw[i] || '') + (raw[i + 1] || '')).trim();
        if (piece) out.push(piece);
      }
      return out.length ? out : [str];
    }

    function wordWrapSegment(seg) {
      const words = seg.trim().split(/\s+/);
      const lines = [];
      let line = '';
      for (const w of words) {
        if ((line + ' ' + w).trim().length <= maxLen) {
          line = (line + ' ' + w).trim();
        } else {
          if (line) lines.push(line);
          line = w.length > maxLen ? w.slice(0, maxLen) : w;
        }
      }
      if (line) lines.push(line);
      return lines;
    }

    const sentences = splitByBoundary(clean, /([.!?।\n]+)/);
    const fineSegments = [];
    for (const sentence of sentences) {
      if (sentence.length <= maxLen) {
        fineSegments.push(sentence);
      } else {
        const clauses = splitByBoundary(sentence, /([,;]+)/);
        for (const clause of clauses) {
          if (clause.length <= maxLen) {
            fineSegments.push(clause);
          } else {
            fineSegments.push(...wordWrapSegment(clause));
          }
        }
      }
    }

    const chunks = [];
    let current = '';
    for (const seg of fineSegments) {
      if (!current) {
        current = seg;
      } else if ((current + ' ' + seg).length <= maxLen) {
        current += ' ' + seg;
      } else {
        chunks.push(current);
        current = seg;
      }
    }
    if (current) chunks.push(current);

    return chunks.length ? chunks : [clean.slice(0, maxLen)];
  }

  /**
   * Plays a pleasant synthesized earcon chime via Web Audio API
   */
  function playTone(type = 'chime') {
    if (isMuted) return;
    try {
      if (!audioContext) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) audioContext = new AudioCtx();
      }
      if (!audioContext) return;
      if (audioContext.state === 'suspended') {
        audioContext.resume().catch(() => {});
      }

      const now = audioContext.currentTime;
      const osc = audioContext.createOscillator();
      const gain = audioContext.createGain();
      osc.connect(gain);
      gain.connect(audioContext.destination);

      if (type === 'start') {
        osc.frequency.setValueAtTime(440, now);
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.15);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.25);
      } else if (type === 'success') {
        osc.frequency.setValueAtTime(587.33, now);
        osc.frequency.setValueAtTime(880, now + 0.1);
        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc.start(now);
        osc.stop(now + 0.35);
      } else if (type === 'alert') {
        osc.frequency.setValueAtTime(320, now);
        osc.frequency.linearRampToValueAtTime(240, now + 0.25);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
        osc.start(now);
        osc.stop(now + 0.3);
      } else {
        osc.frequency.setValueAtTime(600, now);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        osc.start(now);
        osc.stop(now + 0.1);
      }
    } catch (_) {}
  }

  /**
   * Play TTS through same-origin /api/tts endpoint using single unlocked sharedAudio element
   */
  function playSameOriginTts(fullText, ttsLang, onStart, onEnd, options = {}) {
    const audio = ensureSharedAudio();
    if (!audio || (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:')) {
      handleAudioUnavailable(fullText, ttsLang, onStart, onEnd, options);
      return;
    }

    const sessionId = activeAudioSessionId;
    const chunks = splitIntoTtsChunks(fullText, 150);
    let chunkIndex = 0;

    if (typeof window !== 'undefined' && typeof window.logInspectorEvent === 'function') {
      window.logInspectorEvent('TTS_PROXY_PLAY', 'SameOrigin_API_TTS', {
        language: ttsLang,
        chunks: chunks.length,
        unlocked: audioUnlocked,
        textPreview: fullText.slice(0, 60) + (fullText.length > 60 ? '...' : '')
      });
    }

    if (onStart) {
      onStart({
        text: fullText,
        mode: `${ttsLang}_same_origin_tts`,
        voice: `KFS Vaani Server TTS (${ttsLang})`,
        isNative: true
      });
    }
    if (onCaptionUpdateCallback) {
      onCaptionUpdateCallback(fullText, true);
    }

    function playNextChunk() {
      if (sessionId !== activeAudioSessionId) return;

      if (chunkIndex >= chunks.length) {
        audio.onended = null;
        audio.onerror = null;
        if (onCaptionUpdateCallback) onCaptionUpdateCallback(fullText, false);
        if (onEnd) onEnd();
        if (onSpeechEndCallback) onSpeechEndCallback();
        return;
      }

      const chunk = chunks[chunkIndex++];
      const ttsUrl = `/api/tts?lang=${encodeURIComponent(ttsLang)}&q=${encodeURIComponent(chunk)}`;

      audio.onended = function() {
        if (sessionId !== activeAudioSessionId) return;
        playNextChunk();
      };

      audio.onerror = function() {
        if (sessionId !== activeAudioSessionId) return;
        audio.onended = null;
        audio.onerror = null;
        handleAudioUnavailable(fullText, ttsLang, onStart, onEnd, options);
      };

      audio.muted = false;
      audio.src = ttsUrl;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          if (sessionId !== activeAudioSessionId) return;
          audio.onended = null;
          audio.onerror = null;
          handleAudioUnavailable(fullText, ttsLang, onStart, onEnd, options);
        });
      }
    }

    playNextChunk();
  }

  /**
   * Handle missing server TTS: ONLY use native OS Web Speech if a true native voice exists;
   * NEVER pass non-Latin script (ml, ta, hi) to an English SAPI voice!
   */
  function handleAudioUnavailable(fullText, langPrefix, onStart, onEnd, options = {}) {
    const langCode = `${langPrefix}-IN`;
    const voiceInfo = synth ? findVoiceForLang(langCode) : null;
    const canFallbackToWebSpeech = synth && voiceInfo && (voiceInfo.isNative || langPrefix === 'en');

    if (canFallbackToWebSpeech) {
      speakWithChunkedWebSpeech(fullText, langCode, voiceInfo, onStart, onEnd, options);
      return;
    }

    if (typeof window !== 'undefined' && typeof window.logInspectorEvent === 'function') {
      window.logInspectorEvent('TTS_CAPTIONS_FALLBACK', 'CaptionsOnly', {
        language: langPrefix,
        reason: 'no_native_os_voice_and_proxy_unavailable'
      });
    }
    if (onStart) {
      onStart({ text: fullText, mode: 'captions_only', statusMessage: 'Audio unavailable — showing live captions' });
    }
    simulateCaptions(fullText, onEnd, 'Audio unavailable — showing live captions');
  }

  /**
   * Desktop Chrome safe Web Speech fallback playback:
   * - Splits text into <= 160-char chunks so Chrome never freezes mid-sentence
   * - Applies 60ms delay only after synth.cancel() when speech was active
   */
  function speakWithChunkedWebSpeech(text, langCode, voiceInfo, onStart, onEnd, options = {}) {
    const sessionId = activeAudioSessionId;
    const chunks = splitIntoTtsChunks(text, 160);
    let idx = 0;

    if (onStart) {
      onStart({
        text,
        mode: 'web_speech',
        voice: voiceInfo && voiceInfo.voice ? voiceInfo.voice.name : 'default',
        isNative: Boolean(voiceInfo && voiceInfo.isNative)
      });
    }
    if (onCaptionUpdateCallback) {
      onCaptionUpdateCallback(text, true);
    }

    function speakNext() {
      if (sessionId !== activeAudioSessionId) return;
      if (idx >= chunks.length) {
        currentUtterance = null;
        if (onCaptionUpdateCallback) onCaptionUpdateCallback(text, false);
        if (onEnd) onEnd();
        if (onSpeechEndCallback) onSpeechEndCallback();
        return;
      }

      const chunk = chunks[idx++];
      const utterance = new SpeechSynthesisUtterance(chunk);
      currentUtterance = utterance;
      utterance.lang = (voiceInfo && voiceInfo.voice && voiceInfo.voice.lang) ? voiceInfo.voice.lang : langCode;
      utterance.rate = 1.0;
      utterance.pitch = 1.0;

      if (voiceInfo && voiceInfo.voice) {
        utterance.voice = voiceInfo.voice;
      }

      utterance.onend = function() {
        if (sessionId !== activeAudioSessionId) return;
        speakNext();
      };

      utterance.onerror = function() {
        if (sessionId !== activeAudioSessionId) return;
        currentUtterance = null;
        simulateCaptions(text, onEnd, 'Audio unavailable — showing live captions');
      };

      try {
        synth.speak(utterance);
      } catch (_) {
        currentUtterance = null;
        simulateCaptions(text, onEnd, 'Audio unavailable — showing live captions');
      }
    }

    if (options && options.synthWasActive) {
      activeSpeakDelayTimer = setTimeout(() => {
        activeSpeakDelayTimer = null;
        if (sessionId === activeAudioSessionId) {
          speakNext();
        }
      }, 60);
    } else {
      speakNext();
    }
  }

  /**
   * Speak a text string with live caption updates and universal cross-browser fallback
   */
  function speak(text, langCode = 'en-IN', onStart = null, onEnd = null) {
    const synthWasActive = Boolean(synth && (synth.speaking || synth.pending));
    stop();
    const sessionId = activeAudioSessionId;
    const cleanText = String(text || '').trim();
    if (!cleanText) return;

    if (isMuted) {
      if (onStart) onStart({ text: cleanText, mode: 'muted' });
      simulateCaptions(cleanText, onEnd);
      return;
    }

    const langPrefix = (langCode || 'en').split('-')[0].toLowerCase();
    const canUseSameOriginTts = typeof window !== 'undefined' &&
      window.location &&
      window.location.protocol !== 'file:' &&
      Boolean(ensureSharedAudio());

    // Prefer consistent high-clarity same-origin server TTS across all 4 languages on desktop & mobile
    // (avoids silent Android/Samsung OS regional stubs and uneven/slowed Windows SAPI English playback)
    if (canUseSameOriginTts && ['ml', 'ta', 'hi', 'en'].includes(langPrefix)) {
      playSameOriginTts(cleanText, langPrefix, onStart, onEnd, { synthWasActive });
      return;
    }

    const voiceInfo = synth ? findVoiceForLang(langCode) : null;
    if (langPrefix !== 'en' && (!voiceInfo || !voiceInfo.isNative)) {
      handleAudioUnavailable(cleanText, langPrefix, onStart, onEnd, { synthWasActive });
      return;
    }

    if (!synth || !voiceInfo) {
      handleAudioUnavailable(cleanText, langPrefix, onStart, onEnd, { synthWasActive });
      return;
    }

    if (sessionId === activeAudioSessionId) {
      speakWithChunkedWebSpeech(cleanText, langCode, voiceInfo, onStart, onEnd, { synthWasActive });
    }
  }

  /**
   * Simulates visual caption reading pacing when TTS is muted or unavailable
   */
  function simulateCaptions(text, onEnd, statusMessage = null) {
    const sessionId = activeAudioSessionId;
    if (onCaptionUpdateCallback) onCaptionUpdateCallback(text, true, statusMessage);
    const words = (text || '').split(/\s+/);
    const duration = Math.min(5000, Math.max(1500, words.length * 280));

    captionTimerId = setTimeout(() => {
      captionTimerId = null;
      if (sessionId !== activeAudioSessionId) return;
      if (onCaptionUpdateCallback) onCaptionUpdateCallback(text, false, statusMessage);
      if (onEnd) onEnd();
      if (onSpeechEndCallback) onSpeechEndCallback();
    }, duration);
  }

  function stop() {
    activeAudioSessionId++;

    if (activeSpeakDelayTimer) {
      clearTimeout(activeSpeakDelayTimer);
      activeSpeakDelayTimer = null;
    }
    if (captionTimerId) {
      clearTimeout(captionTimerId);
      captionTimerId = null;
    }

    if (sharedAudio) {
      sharedAudio.onended = null;
      sharedAudio.onerror = null;
      try {
        sharedAudio.pause();
        sharedAudio.currentTime = 0;
      } catch (_) {}
    }

    if (synth && (synth.speaking || synth.pending)) {
      try {
        synth.cancel();
      } catch (_) {}
    }
    currentUtterance = null;
  }

  function setMuted(muted) {
    isMuted = !!muted;
    if (isMuted) stop();
  }

  function getMuted() {
    return isMuted;
  }

  function setCaptionCallback(cb) {
    onCaptionUpdateCallback = cb;
  }

  function setSpeechEndCallback(cb) {
    onSpeechEndCallback = cb;
  }

  function getDiagnostics() {
    const voices = loadVoices();
    return {
      speechSynthesisSupported: typeof window !== 'undefined' && 'speechSynthesis' in window,
      totalVoicesInstalled: voices.length,
      hasNativeTamilVoice: hasNativeVoiceFor('ta'),
      hasNativeMalayalamVoice: hasNativeVoiceFor('ml'),
      hasNativeHindiVoice: hasNativeVoiceFor('hi'),
      installedLanguages: Array.from(new Set(voices.map(v => v.lang))),
      audioContextState: audioContext ? audioContext.state : 'uninitialized',
      sharedAudioUnlocked: audioUnlocked,
      isMuted: isMuted
    };
  }

  return {
    init: init,
    unlock: unlock,
    speak: speak,
    stop: stop,
    playTone: playTone,
    setMuted: setMuted,
    getMuted: getMuted,
    setCaptionCallback: setCaptionCallback,
    setSpeechEndCallback: setSpeechEndCallback,
    findVoiceForLang: findVoiceForLang,
    hasNativeVoiceFor: hasNativeVoiceFor,
    splitIntoTtsChunks: splitIntoTtsChunks,
    getDiagnostics: getDiagnostics
  };
})();

if (typeof window !== 'undefined') {
  window.AudioEngine = AudioEngine;
}
