/**
 * KFS Vaani - Audio Engine (Text-to-Speech & Sound Feedback)
 * Handles Web Speech API, synthesized audio tones, captions sync,
 * and graceful voice fallback when regional voices are missing.
 * Special Feature: Native Audio() fallback for Tamil & Malayalam when Windows lacks native voices.
 */

const AudioEngine = (function() {
  let synth = null;
  let availableVoices = [];
  let currentUtterance = null;
  let currentAudio = null;
  let activeAudioSessionId = 0;
  let audioContext = null;
  let isMuted = false;
  let onCaptionUpdateCallback = null;
  let onSpeechEndCallback = null;

  // Initialize Web Speech Synthesis & Web Audio API
  function init() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      synth = window.speechSynthesis;
      loadVoices();
      if (synth.onvoiceschanged !== undefined) {
        synth.onvoiceschanged = loadVoices;
      }
    }

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        audioContext = new AudioCtx();
      }
    } catch (e) {
      console.warn("Web Audio Context not initialized:", e);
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

    const prefix = (langCode || 'en').split('-')[0].toLowerCase(); // e.g., 'ml', 'hi', 'ta', 'en'
    
    // 1. Direct match on full code (e.g., 'ta-IN', 'ml-IN', 'hi-IN')
    let match = availableVoices.find(v => (v.lang || '').toLowerCase() === langCode.toLowerCase());
    if (match) return { voice: match, isNative: true };

    // 2. Precise prefix match on language tag (e.g. 'ta-IN' for prefix 'ta', never 'tat' or partial names)
    match = availableVoices.find(v => {
      const vl = (v.lang || '').toLowerCase();
      return vl === prefix || vl.startsWith(prefix + '-') || vl.startsWith(prefix + '_');
    });
    if (match) return { voice: match, isNative: true };

    // 3. Match explicit full language name in voice name (e.g. 'Tamil', 'Malayalam', 'Hindi')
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

    // 4. Fallback to Indian English or English
    const inEn = availableVoices.find(v => (v.lang || '').toLowerCase().includes('en-in') || (v.name || '').toLowerCase().includes('india'));
    if (inEn) return { voice: inEn, isNative: false };

    // 5. Default voice
    return { voice: availableVoices[0], isNative: false };
  }

  /**
   * Check if native regional voice exists in system.
   * Guardrail: Never match 2-letter codes like 'ta' as substrings in voice names (e.g. "United States"),
   * which causes Windows to falsely claim it has a native Tamil voice.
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
   * Splits a long text string into safe chunks for Google Translate TTS URL
   * @param {string} text 
   * @param {number} maxLen 
   */
  function splitIntoTtsChunks(text, maxLen = 170) {
    if (!text || text.length <= maxLen) return [text];
    
    // Split by punctuation (period, question mark, comma, semicolon, newline)
    const rawSentences = text.split(/([.,?;\n]+)/);
    const chunks = [];
    let currentChunk = "";

    for (let i = 0; i < rawSentences.length; i++) {
      const part = rawSentences[i];
      if ((currentChunk + part).length <= maxLen) {
        currentChunk += part;
      } else {
        if (currentChunk.trim()) chunks.push(currentChunk.trim());
        currentChunk = part;
      }
    }
    if (currentChunk.trim()) {
      chunks.push(currentChunk.trim());
    }

    return chunks.length ? chunks : [text.slice(0, maxLen)];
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
        audioContext.resume();
      }

      const now = audioContext.currentTime;
      const osc = audioContext.createOscillator();
      const gain = audioContext.createGain();
      osc.connect(gain);
      gain.connect(audioContext.destination);

      if (type === 'start') {
        // Soft rising chime
        osc.frequency.setValueAtTime(440, now);
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.15);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.25);
      } else if (type === 'success') {
        // High double ding
        osc.frequency.setValueAtTime(587.33, now); // D5
        osc.frequency.setValueAtTime(880, now + 0.1); // A5
        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc.start(now);
        osc.stop(now + 0.35);
      } else if (type === 'alert') {
        // Gentle caution tone
        osc.frequency.setValueAtTime(320, now);
        osc.frequency.linearRampToValueAtTime(240, now + 0.25);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
        osc.start(now);
        osc.stop(now + 0.3);
      } else {
        // Default clean click/pop
        osc.frequency.setValueAtTime(600, now);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        osc.start(now);
        osc.stop(now + 0.1);
      }
    } catch (e) {
      // AudioContext might be blocked until user gesture
    }
  }

  /**
   * Plays vernacular TTS using Audio() online fallback when Windows has no native voice
   */
  function playAudioTtsFallback(fullText, ttsLang = 'ta', onStart, onEnd) {
    stop();
    const sessionId = ++activeAudioSessionId;
    const chunks = splitIntoTtsChunks(fullText, 170);
    let chunkIndex = 0;

    const langNameMap = {
      ta: 'Tamil',
      ml: 'Malayalam',
      hi: 'Hindi'
    };
    const displayName = langNameMap[ttsLang] || ttsLang.toUpperCase();

    if (typeof window !== 'undefined' && typeof window.logInspectorEvent === 'function') {
      window.logInspectorEvent("TTS_AUDIO_FALLBACK", `Google_${displayName}_TTS`, {
        language: ttsLang,
        chunks: chunks.length,
        textPreview: fullText.slice(0, 65) + '...'
      });
    }

    if (onStart) {
      onStart({
        text: fullText,
        mode: `${ttsLang}_audio_tts_fallback`,
        voice: `Google ${displayName} TTS (Online Fallback)`,
        isNative: true
      });
    }
    if (onCaptionUpdateCallback) {
      onCaptionUpdateCallback(fullText, true);
    }

    function playNextChunk() {
      if (sessionId !== activeAudioSessionId) return;

      if (chunkIndex >= chunks.length) {
        currentAudio = null;
        if (onCaptionUpdateCallback) onCaptionUpdateCallback(fullText, false);
        if (onEnd) onEnd();
        if (onSpeechEndCallback) onSpeechEndCallback();
        return;
      }

      const chunk = chunks[chunkIndex++];
      const encoded = encodeURIComponent(chunk);
      const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${ttsLang}&client=tw-ob&q=${encoded}`;
      const audio = new Audio(ttsUrl);
      currentAudio = audio;

      audio.onended = function() {
        if (sessionId !== activeAudioSessionId) return;
        playNextChunk();
      };

      audio.onerror = function(err) {
        if (sessionId !== activeAudioSessionId) return;
        console.warn(`${displayName} Audio() TTS failed or offline, falling back to Web Speech / Captions:`, err);
        currentAudio = null;
        fallbackWebSpeechOrCaptions(fullText, `${ttsLang}-IN`, onStart, onEnd);
      };

      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise.catch(function(err) {
          if (sessionId !== activeAudioSessionId) return;
          console.warn(`Audio play() blocked or offline for ${displayName}, falling back:`, err);
          currentAudio = null;
          fallbackWebSpeechOrCaptions(fullText, `${ttsLang}-IN`, onStart, onEnd);
        });
      }
    }

    playNextChunk();
  }

  /**
   * Fallback to Web Speech or Visual Captions if offline
   */
  function fallbackWebSpeechOrCaptions(text, langCode, onStart, onEnd) {
    if (synth) {
      const voiceInfo = findVoiceForLang(langCode) || findVoiceForLang('en-IN');
      const utterance = new SpeechSynthesisUtterance(text);
      currentUtterance = utterance;
      utterance.lang = langCode;
      if (voiceInfo && voiceInfo.voice) {
        utterance.voice = voiceInfo.voice;
      }
      utterance.onstart = function() {
        if (onStart) onStart({ text, mode: 'web_speech_fallback' });
        if (onCaptionUpdateCallback) onCaptionUpdateCallback(text, true);
      };
      utterance.onend = function() {
        currentUtterance = null;
        if (onCaptionUpdateCallback) onCaptionUpdateCallback(text, false);
        if (onEnd) onEnd();
        if (onSpeechEndCallback) onSpeechEndCallback();
      };
      utterance.onerror = function() {
        currentUtterance = null;
        simulateCaptions(text, onEnd);
      };
      try {
        synth.speak(utterance);
        return;
      } catch (e) {
        // Fall through to simulateCaptions
      }
    }
    simulateCaptions(text, onEnd);
  }

  /**
   * Speak a text string with live caption updates and voice fallback
   * @param {string} text 
   * @param {string} langCode 
   * @param {Function} onStart 
   * @param {Function} onEnd 
   */
  function speak(text, langCode = 'en-IN', onStart = null, onEnd = null) {
    stop();

    if (isMuted) {
      if (onStart) onStart({ text, mode: 'muted' });
      simulateCaptions(text, onEnd);
      return;
    }

    playTone('start');

    // Special Guardrail for Tamil and Malayalam:
    // When lang is 'ta' or 'ml', check speechSynthesis.getVoices() for a matching regional voice.
    // If Windows/browser has no native voice installed, use the Audio() TTS fallback (tl=ta or tl=ml)
    const langPrefix = (langCode || 'en').split('-')[0].toLowerCase();
    const hasNative = hasNativeVoiceFor(langPrefix);

    if (!hasNative && (langPrefix === 'ta' || langPrefix === 'ml' || langPrefix === 'hi')) {
      playAudioTtsFallback(text, langPrefix, onStart, onEnd);
      return;
    }

    if (!synth) {
      console.warn("SpeechSynthesis not supported; falling back to visual captions.");
      if (onStart) onStart({ text, mode: 'fallback_captions' });
      simulateCaptions(text, onEnd);
      return;
    }

    const voiceInfo = findVoiceForLang(langCode);
    const utterance = new SpeechSynthesisUtterance(text);
    currentUtterance = utterance;

    utterance.lang = langCode;
    utterance.rate = 0.95; // Slightly slower for clear rural / shopkeeper comprehension
    utterance.pitch = 1.0;

    if (voiceInfo && voiceInfo.voice) {
      utterance.voice = voiceInfo.voice;
    }

    utterance.onstart = function() {
      if (onStart) onStart({ text, mode: 'tts', voice: voiceInfo ? voiceInfo.voice.name : 'default', isNative: voiceInfo ? voiceInfo.isNative : false });
      if (onCaptionUpdateCallback) onCaptionUpdateCallback(text, true);
    };

    utterance.onboundary = function(event) {
      if (event.name === 'word' && onCaptionUpdateCallback) {
        const charIndex = event.charIndex;
        onCaptionUpdateCallback(text, true, charIndex);
      }
    };

    utterance.onend = function() {
      currentUtterance = null;
      if (onCaptionUpdateCallback) onCaptionUpdateCallback(text, false);
      if (onEnd) onEnd();
      if (onSpeechEndCallback) onSpeechEndCallback();
    };

    utterance.onerror = function(err) {
      console.warn("SpeechSynthesis error:", err);
      currentUtterance = null;
      simulateCaptions(text, onEnd);
    };

    try {
      synth.speak(utterance);
    } catch (e) {
      console.warn("synth.speak failed:", e);
      simulateCaptions(text, onEnd);
    }
  }

  /**
   * Simulates visual caption reading pacing when TTS is muted or unsupported
   */
  function simulateCaptions(text, onEnd) {
    if (onCaptionUpdateCallback) onCaptionUpdateCallback(text, true);
    const words = (text || '').split(/\s+/);
    const duration = Math.min(5000, Math.max(1500, words.length * 280));
    
    setTimeout(() => {
      if (onCaptionUpdateCallback) onCaptionUpdateCallback(text, false);
      if (onEnd) onEnd();
      if (onSpeechEndCallback) onSpeechEndCallback();
    }, duration);
  }

  function stop() {
    activeAudioSessionId++;
    if (currentAudio) {
      try {
        currentAudio.pause();
        currentAudio.currentTime = 0;
      } catch (e) {}
      currentAudio = null;
    }
    if (synth && synth.speaking) {
      synth.cancel();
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
      isMuted: isMuted
    };
  }

  return {
    init: init,
    speak: speak,
    stop: stop,
    playTone: playTone,
    setMuted: setMuted,
    getMuted: getMuted,
    setCaptionCallback: setCaptionCallback,
    setSpeechEndCallback: setSpeechEndCallback,
    findVoiceForLang: findVoiceForLang,
    hasNativeVoiceFor: hasNativeVoiceFor,
    getDiagnostics: getDiagnostics
  };
})();

if (typeof window !== 'undefined') {
  window.AudioEngine = AudioEngine;
}
