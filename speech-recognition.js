/**
 * KFS Vaani - Universal Speech Recognition & Mic Fallback Engine
 * - Uses native SpeechRecognition / webkitSpeechRecognition where supported (Desktop Chrome, Android Chrome).
 * - Automatically falls back to MediaRecorder + getUserMedia + POST /api/transcribe when SpeechRecognition
 *   is missing or errors with 'unsupported' / 'service-not-allowed' (Samsung Internet, Firefox, iOS Safari).
 * - Signals 'needs_text_input' gracefully in zero-key mode so UI focuses editable input cleanly.
 */

const VoiceInputEngine = (function() {
  let recognition = null;
  let isListening = false;
  let activeMode = 'none'; // 'speech_recognition' | 'media_recorder'
  let preferMediaRecorder = false;
  let onResultCallback = null;
  let onStateChangeCallback = null;
  let currentLang = 'en-IN';
  let isSupported = false;
  let speechRecAvailable = false;
  let mediaRecorderAvailable = false;

  // MediaRecorder fallback state
  let activeStream = null;
  let mediaRecorder = null;
  let recordedChunks = [];
  let recorderStopTimer = null;

  function detectMediaRecorder() {
    if (typeof navigator === 'undefined' || typeof window === 'undefined') return false;
    return Boolean(
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function' &&
      typeof window.MediaRecorder !== 'undefined'
    );
  }

  function init() {
    mediaRecorderAvailable = detectMediaRecorder();
    const SpeechRec = (typeof window !== 'undefined') && (window.SpeechRecognition || window.webkitSpeechRecognition);

    if (SpeechRec) {
      speechRecAvailable = true;
      try {
        recognition = new SpeechRec();
        recognition.continuous = false;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onstart = function() {
          isListening = true;
          activeMode = 'speech_recognition';
          if (onStateChangeCallback) onStateChangeCallback('listening', { mode: 'speech_recognition' });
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
          const errCode = event && event.error ? event.error : 'unknown';
          console.warn('Speech recognition error:', errCode);
          isListening = false;
          activeMode = 'none';

          // Automatically fall back to MediaRecorder + /api/transcribe when browser lacks cloud STT
          if ((errCode === 'service-not-allowed' || errCode === 'language-not-supported' || errCode === 'not-allowed') && mediaRecorderAvailable && errCode !== 'not-allowed') {
            preferMediaRecorder = true;
            startMediaRecorderFallback(currentLang, onResultCallback, onStateChangeCallback);
            return;
          }

          if (onStateChangeCallback) {
            onStateChangeCallback(errCode === 'not-allowed' ? 'permission_denied' : 'error', errCode);
          }
        };

        recognition.onend = function() {
          if (activeMode === 'speech_recognition') {
            isListening = false;
            activeMode = 'none';
            if (onStateChangeCallback) onStateChangeCallback('stopped');
          }
        };
      } catch (e) {
        console.warn('SpeechRec instantiation failed:', e);
        speechRecAvailable = false;
        recognition = null;
      }
    } else {
      speechRecAvailable = false;
    }

    isSupported = speechRecAvailable || mediaRecorderAvailable;
  }

  function pickRecorderMimeType() {
    if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') return '';
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    if (typeof window.MediaRecorder.isTypeSupported !== 'function') return '';
    for (const mime of candidates) {
      if (window.MediaRecorder.isTypeSupported(mime)) return mime;
    }
    return '';
  }

  function cleanupStream() {
    if (recorderStopTimer) {
      clearTimeout(recorderStopTimer);
      recorderStopTimer = null;
    }
    if (activeStream) {
      try {
        activeStream.getTracks().forEach(t => t.stop());
      } catch (_) {}
      activeStream = null;
    }
  }

  async function uploadRecordedAudio(blob, mimeType, langCode) {
    const langPrefix = (langCode || 'en').split('-')[0].toLowerCase();
    if (onStateChangeCallback) onStateChangeCallback('transcribing', { mode: 'media_recorder' });

    if (typeof fetch !== 'function' || (typeof window !== 'undefined' && window.location.protocol === 'file:')) {
      if (onStateChangeCallback) onStateChangeCallback('needs_text_input', { reason: 'offline_no_server' });
      return;
    }

    try {
      const res = await fetch(`/api/transcribe?lang=${encodeURIComponent(langPrefix)}`, {
        method: 'POST',
        headers: {
          'Content-Type': mimeType || 'audio/webm',
          'x-kfs-lang': langPrefix
        },
        body: blob
      });
      const data = await res.json();
      if (res.ok && data && data.ok && data.transcript) {
        if (onResultCallback) {
          onResultCallback({
            final: String(data.transcript).trim(),
            interim: '',
            isFinal: true
          });
        }
        if (onStateChangeCallback) onStateChangeCallback('stopped', { mode: 'media_recorder', provider: data.provider });
      } else {
        if (onStateChangeCallback) {
          onStateChangeCallback('needs_text_input', data || { mode: 'deterministic_only' });
        }
      }
    } catch (err) {
      if (onStateChangeCallback) {
        onStateChangeCallback('needs_text_input', { error: err.message });
      }
    }
  }

  async function startMediaRecorderFallback(langCode, onResult, onStateChange) {
    if (!mediaRecorderAvailable) {
      if (onStateChange) onStateChange('needs_text_input', { reason: 'unsupported' });
      return false;
    }

    currentLang = langCode || 'en-IN';
    onResultCallback = onResult;
    onStateChangeCallback = onStateChange;
    recordedChunks = [];

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      activeStream = stream;
      const preferredMime = pickRecorderMimeType();
      mediaRecorder = preferredMime
        ? new window.MediaRecorder(stream, { mimeType: preferredMime })
        : new window.MediaRecorder(stream);

      mediaRecorder.ondataavailable = function(e) {
        if (e.data && e.data.size > 0) {
          recordedChunks.push(e.data);
        }
      };

      mediaRecorder.onstop = function() {
        const mimeType = (mediaRecorder && mediaRecorder.mimeType) || preferredMime || 'audio/webm';
        const blob = new Blob(recordedChunks, { type: mimeType });
        recordedChunks = [];
        isListening = false;
        activeMode = 'none';
        cleanupStream();
        if (blob.size > 0) {
          uploadRecordedAudio(blob, mimeType, currentLang);
        } else if (onStateChangeCallback) {
          onStateChangeCallback('needs_text_input', { reason: 'empty_audio' });
        }
      };

      mediaRecorder.onerror = function(err) {
        isListening = false;
        activeMode = 'none';
        cleanupStream();
        if (onStateChangeCallback) onStateChangeCallback('needs_text_input', err);
      };

      mediaRecorder.start();
      isListening = true;
      activeMode = 'media_recorder';
      if (onStateChangeCallback) onStateChangeCallback('listening', { mode: 'media_recorder' });

      // Safety auto-stop after 12 seconds so recording cannot stay open indefinitely
      recorderStopTimer = setTimeout(() => {
        if (isListening && activeMode === 'media_recorder') {
          stop();
        }
      }, 12000);

      return true;
    } catch (err) {
      isListening = false;
      activeMode = 'none';
      cleanupStream();
      if (onStateChangeCallback) {
        onStateChangeCallback('needs_text_input', { reason: err.name || 'mic_denied', message: err.message });
      }
      return false;
    }
  }

  function start(langCode = 'en-IN', onResult, onStateChange) {
    currentLang = langCode;
    onResultCallback = onResult;
    onStateChangeCallback = onStateChange;

    if (!preferMediaRecorder && speechRecAvailable && recognition) {
      recognition.lang = langCode;
      try {
        if (isListening && activeMode === 'speech_recognition') {
          recognition.stop();
        }
        recognition.start();
        return true;
      } catch (e) {
        console.warn('SpeechRecognition start failed, attempting MediaRecorder fallback:', e);
        preferMediaRecorder = true;
      }
    }

    if (mediaRecorderAvailable) {
      startMediaRecorderFallback(langCode, onResult, onStateChange);
      return true;
    }

    if (onStateChange) onStateChange('needs_text_input', { reason: 'unsupported' });
    return false;
  }

  function stop() {
    if (activeMode === 'media_recorder' && mediaRecorder && mediaRecorder.state !== 'inactive') {
      try {
        mediaRecorder.stop();
      } catch (_) {
        cleanupStream();
      }
      isListening = false;
      activeMode = 'none';
      return;
    }

    if (recognition && isListening) {
      try {
        recognition.stop();
      } catch (_) {}
    }
    isListening = false;
    activeMode = 'none';
  }

  function getStatus() {
    return {
      isSupported: speechRecAvailable || mediaRecorderAvailable,
      speechRecAvailable: speechRecAvailable,
      mediaRecorderAvailable: mediaRecorderAvailable,
      activeMode: activeMode,
      isListening: isListening,
      currentLang: currentLang,
      isSecureContext: typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true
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
