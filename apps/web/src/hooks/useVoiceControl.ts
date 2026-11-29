import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceSettings } from '../types/ide';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function useVoiceControl(settings: VoiceSettings) {
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const sttSupported = getSpeechRecognitionCtor() !== null;
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore cleanup error
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore stop error
    }
    recognitionRef.current = null;
    setIsListening(false);
  }, []);

  const toggleListening = useCallback(
    (onFinalTranscript: (text: string) => void) => {
      setVoiceError(null);
      if (isListening) {
        stopListening();
        return;
      }
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setVoiceError('Speech-to-text is not supported in this browser (try Chrome or Edge).');
        return;
      }
      try {
        const rec = new Ctor();
        rec.lang = navigator.language || 'en-US';
        rec.continuous = false;
        rec.interimResults = false;
        rec.onresult = (ev) => {
          const chunks: string[] = [];
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const res = ev.results[i];
            if (res && res[0]?.transcript) {
              chunks.push(res[0].transcript.trim());
            }
          }
          const combined = chunks.join(' ').trim();
          if (combined) onFinalTranscript(combined);
        };
        rec.onerror = (ev) => {
          setVoiceError(
            ev.error === 'not-allowed'
              ? 'Microphone access denied. Allow mic permission in browser settings.'
              : `Voice input error: ${ev.error ?? 'unknown'}`,
          );
          setIsListening(false);
        };
        rec.onend = () => {
          setIsListening(false);
          recognitionRef.current = null;
        };
        recognitionRef.current = rec;
        rec.start();
        setIsListening(true);
      } catch (err) {
        setVoiceError(err instanceof Error ? err.message : String(err));
        setIsListening(false);
      }
    },
    [isListening, stopListening],
  );

  const stopSpeaking = useCallback(() => {
    if (!ttsSupported) return;
    window.speechSynthesis.cancel();
    setIsSpeaking(false);
  }, [ttsSupported]);

  const speak = useCallback(
    (rawText: string) => {
      if (!ttsSupported) {
        setVoiceError('Text-to-speech is not supported in this browser.');
        return;
      }
      const cleaned = rawText
        .replace(/[`*_#]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1200);
      if (!cleaned) return;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(cleaned);
      utter.rate = Math.max(0.7, Math.min(1.6, settings.speechRate || 1.0));
      utter.onstart = () => setIsSpeaking(true);
      utter.onend = () => setIsSpeaking(false);
      utter.onerror = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utter);
    },
    [ttsSupported, settings.speechRate],
  );

  return {
    sttSupported,
    ttsSupported,
    isListening,
    isSpeaking,
    voiceError,
    clearVoiceError: () => setVoiceError(null),
    toggleListening,
    stopListening,
    speak,
    stopSpeaking,
  };
}
