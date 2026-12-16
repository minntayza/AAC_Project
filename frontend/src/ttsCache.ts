import { textToSpeech } from './api';

const MAX_CACHE_ENTRIES = 200;

// In-memory cache: normalized Burmese text -> Blob Object URL
const audioUrlCache = new Map<string, string>();
// Deduplicate concurrent fetches for the exact same text
const inFlightFetches = new Map<string, Promise<string | null>>();

// Single reusable Audio element prevents overlapping voices and avoids mobile Safari gesture-loss
let sharedAudio: HTMLAudioElement | null = null;
let audioUnlocked = false;
let currentPlayToken = 0;

// Tiny silent WAV (44 bytes) used once on cold-path taps to unlock mobile Safari audio synchronously
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

function getSharedAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!sharedAudio) {
    sharedAudio = new Audio();
    sharedAudio.preload = 'auto';
  }
  return sharedAudio;
}

export function cleanTextForSpeech(text: string): string {
  return text
    .replace(/(\S+)\s*က\s*/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

function storeInCache(key: string, blobUrl: string): void {
  if (audioUrlCache.has(key)) {
    audioUrlCache.delete(key);
  }
  audioUrlCache.set(key, blobUrl);
  while (audioUrlCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = audioUrlCache.keys().next().value;
    if (oldestKey !== undefined) {
      const oldestUrl = audioUrlCache.get(oldestKey);
      audioUrlCache.delete(oldestKey);
      if (oldestUrl) {
        try {
          URL.revokeObjectURL(oldestUrl);
        } catch {
          // Ignore revoke errors
        }
      }
    }
  }
}

export function getCachedAudioUrl(text: string): string | undefined {
  const key = cleanTextForSpeech(text);
  if (!key) return undefined;
  const cached = audioUrlCache.get(key);
  if (cached) {
    // Refresh LRU order
    audioUrlCache.delete(key);
    audioUrlCache.set(key, cached);
  }
  return cached;
}

export function fetchAndCacheTTS(text: string): Promise<string | null> {
  const key = cleanTextForSpeech(text);
  if (!key) return Promise.resolve(null);

  const cached = getCachedAudioUrl(key);
  if (cached) return Promise.resolve(cached);

  const existing = inFlightFetches.get(key);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const res = await textToSpeech(key);
      if (res.ok && res.headers.get('content-type')?.includes('audio/mpeg')) {
        const blob = await res.blob();
        if (blob.size > 0) {
          const url = URL.createObjectURL(blob);
          storeInCache(key, url);
          return url;
        }
      }
    } catch {
      // Network or backend unavailable — caller will fall back to SpeechSynthesis
    } finally {
      inFlightFetches.delete(key);
    }
    return null;
  })();

  inFlightFetches.set(key, promise);
  return promise;
}

// Gentle background prefetch queue with bounded concurrency
const prefetchQueue: string[] = [];
const queuedSet = new Set<string>();
let activeWorkers = 0;
const MAX_PREFETCH_CONCURRENCY = 3;

function drainPrefetchQueue(): void {
  while (activeWorkers < MAX_PREFETCH_CONCURRENCY && prefetchQueue.length > 0) {
    const nextText = prefetchQueue.shift();
    if (!nextText) continue;
    queuedSet.delete(nextText);

    if (audioUrlCache.has(nextText) || inFlightFetches.has(nextText)) {
      continue;
    }

    activeWorkers++;
    fetchAndCacheTTS(nextText).finally(() => {
      activeWorkers--;
      drainPrefetchQueue();
    });
  }
}

/**
 * Prefetch TTS audio for a list of Burmese labels in the background.
 * When `prioritize` is true, uncached labels are placed at the front of the queue
 * so currently visible cards warm up first.
 */
export function prefetchTTSList(texts: string[], prioritize = false): void {
  const uniqueKeys: string[] = [];
  const seen = new Set<string>();

  for (const raw of texts) {
    const key = cleanTextForSpeech(raw);
    if (!key || seen.has(key) || audioUrlCache.has(key) || inFlightFetches.has(key)) {
      continue;
    }
    seen.add(key);
    uniqueKeys.push(key);
  }

  if (uniqueKeys.length === 0) return;

  if (prioritize) {
    // Move prioritized items to front in order
    for (let i = uniqueKeys.length - 1; i >= 0; i--) {
      const key = uniqueKeys[i];
      if (queuedSet.has(key)) {
        const idx = prefetchQueue.indexOf(key);
        if (idx !== -1) prefetchQueue.splice(idx, 1);
      } else {
        queuedSet.add(key);
      }
      prefetchQueue.unshift(key);
    }
  } else {
    for (const key of uniqueKeys) {
      if (!queuedSet.has(key)) {
        queuedSet.add(key);
        prefetchQueue.push(key);
      }
    }
  }

  drainPrefetchQueue();
}

function speakWithBrowserFallback(cleanText: string): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(cleanText);
      utterance.lang = 'my-MM';
      utterance.rate = 0.9;
      window.speechSynthesis.speak(utterance);
    } catch {
      // Ignore speechSynthesis errors
    }
  }
}

async function playAudioUrl(
  audio: HTMLAudioElement,
  url: string,
  onEnded?: () => void
): Promise<boolean> {
  try {
    audio.onended = null;
    audio.pause();
    audio.currentTime = 0;
    audio.src = url;
    if (onEnded) {
      audio.onended = () => {
        audio.onended = null;
        onEnded();
      };
    }
    await audio.play();
    audioUnlocked = true;
    return true;
  } catch {
    audio.onended = null;
    return false;
  }
}

export function stopTTS(): void {
  currentPlayToken++;
  const audio = getSharedAudio();
  if (audio) {
    audio.onended = null;
    audio.pause();
    audio.currentTime = 0;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
}

/**
 * Speak Burmese text immediately from cache (or custom audio URL),
 * falling back to backend TTS fetch + browser SpeechSynthesis if uncached.
 */
export async function playTTS(
  text: string,
  customAudioUrl?: string,
  onEnded?: () => void
): Promise<void> {
  const token = ++currentPlayToken;
  const audio = getSharedAudio();

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }

  // 1. Custom parent-recorded or bundled audio URL (synchronous fast path)
  if (customAudioUrl && audio) {
    const ok = await playAudioUrl(audio, customAudioUrl, onEnded);
    if (ok) return;
  }

  const cleanText = cleanTextForSpeech(text);
  if (!cleanText) return;

  // 2. Cached AI TTS audio (synchronous fast path — ~0ms latency)
  const cachedUrl = getCachedAudioUrl(cleanText);
  if (cachedUrl && audio) {
    const ok = await playAudioUrl(audio, cachedUrl, onEnded);
    if (ok) return;
  }

  // 3. Cold path: unlock mobile Safari audio synchronously during click gesture before awaiting fetch
  if (audio && !audioUnlocked) {
    try {
      audio.src = SILENT_WAV_DATA_URI;
      const unlockPromise = audio.play();
      if (unlockPromise) {
        unlockPromise
          .then(() => {
            audioUnlocked = true;
          })
          .catch(() => {});
      }
    } catch {
      // Ignore unlock errors
    }
  } else if (audio) {
    audio.onended = null;
    audio.pause();
  }

  const fetchedUrl = await fetchAndCacheTTS(cleanText);

  // If the user tapped another card while we were fetching, discard this stale playback
  if (token !== currentPlayToken) return;

  if (fetchedUrl && audio) {
    const ok = await playAudioUrl(audio, fetchedUrl, onEnded);
    if (ok) return;
  }

  // 4. Offline / error fallback
  if (token === currentPlayToken) {
    speakWithBrowserFallback(cleanText);
    if (onEnded) onEnded();
  }
}
