/**
 * KFS Vaani - Speech Recognition Engine
 * Wraps Web Speech API (webkitSpeechRecognition / SpeechRecognition)
 * Provides Hold-to-Speak, Click-to-Speak, live transcript feedback,
 * and seamless fallback to sample question chips.
 */

const VoiceInputEngine = (function() {
  let recognition = null;
  let isListening = false;
  let onResultCallback = null;
  let onStateChangeCallback = null;
  let currentLang = 'en-IN';
  let isSupported = false;

  function init() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRec) {
      isSupported = true;
      try {
        recognition = new SpeechRec();
        recognition.continuous = false;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onstart = function() {
          isListening = true;
          if (onStateChangeCallback) onStateChangeCallback('listening');
        };

        recognition.onresult = function(event) {
          let interimTranscript = '';
          let finalTranscript = '';

          for (let i = event.resultIndex; i < event.results.length; ++i) {
            const transcript = event.results[i][0].transcript;
            if (event.results[i].isFinal) {
              finalTranscript += transcript;
            } else {
              interimTranscript += transcript;
            }
          }

          if (onResultCallback) {
            onResultCallback({
              final: finalTranscript.trim(),
              interim: interimTranscript.trim(),
              isFinal: !!finalTranscript
            });
          }
        };

        recognition.onerror = function(event) {
          console.warn("Speech recognition error:", event.error);
          isListening = false;
          if (onStateChangeCallback) onStateChangeCallback('error', event.error);
        };

        recognition.onend = function() {
          isListening = false;
          if (onStateChangeCallback) onStateChangeCallback('stopped');
        };
      } catch (e) {
        console.warn("SpeechRec instantiation failed:", e);
        isSupported = false;
      }
    } else {
      isSupported = false;
    }
  }

  function start(langCode = 'en-IN', onResult, onStateChange) {
    if (!isSupported || !recognition) {
      if (onStateChange) onStateChange('unsupported');
      return false;
    }

    currentLang = langCode;
    recognition.lang = langCode;
    onResultCallback = onResult;
    onStateChangeCallback = onStateChange;

    try {
      if (isListening) {
        recognition.stop();
      }
      recognition.start();
      return true;
    } catch (e) {
      console.warn("Error starting speech recognition:", e);
      if (onStateChange) onStateChange('error', e.message);
      return false;
    }
  }

  function stop() {
    if (recognition && isListening) {
      try {
        recognition.stop();
      } catch (e) {
        console.warn("Error stopping speech recognition:", e);
      }
    }
    isListening = false;
  }

  function getStatus() {
    return {
      isSupported: isSupported,
      isListening: isListening,
      currentLang: currentLang
    };
  }

  return {
    init: init,
    start: start,
    stop: stop,
    getStatus: getStatus
  };
})();

if (typeof window !== 'undefined') {
  window.VoiceInputEngine = VoiceInputEngine;
}
