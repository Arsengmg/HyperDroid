const MAX_WAVEFORM_CACHE = 32;
const waveformCache = new Map<string, number[]>();
const inFlightRequests = new Map<string, Promise<number[]>>();
let sharedDecodeCtx: AudioContext | null = null;

function getSharedDecodeContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedDecodeCtx || sharedDecodeCtx.state === 'closed') {
    sharedDecodeCtx = new Ctor();
  }
  return sharedDecodeCtx;
}

/**
 * Decodes real audio file bytes via Web Audio API and computes normalized RMS/peak buckets
 * for timeline waveform rendering. Returns [] cleanly if unavailable or decoding fails.
 */
export async function computeAudioWaveformPeaks(uri: string, bucketCount = 96): Promise<number[]> {
  if (!uri || uri.startsWith('content://') || uri.startsWith('file://')) {
    return [];
  }
  const cacheKey = `${uri}::${bucketCount}`;
  const cached = waveformCache.get(cacheKey);
  if (cached) return cached;

  const existing = inFlightRequests.get(cacheKey);
  if (existing) return existing;

  const ctx = getSharedDecodeContext();
  if (!ctx) return [];

  const job = (async () => {
    try {
      const resp = await fetch(uri);
      if (!resp.ok) return [];
      const buf = await resp.arrayBuffer();
      const decoded = await ctx.decodeAudioData(buf);
      const ch0 = decoded.getChannelData(0);
      const totalSamples = ch0.length;
      if (totalSamples === 0) return [];

      const step = Math.max(1, Math.floor(totalSamples / bucketCount));
      const peaks: number[] = [];
      let maxPeak = 0.001;

      for (let i = 0; i < bucketCount; i++) {
        const start = i * step;
        const end = Math.min(totalSamples, start + step);
        let localMax = 0;
        const stride = Math.max(1, Math.floor((end - start) / 64));
        for (let j = start; j < end; j += stride) {
          const abs = Math.abs(ch0[j]);
          if (abs > localMax) localMax = abs;
        }
        if (localMax > maxPeak) maxPeak = localMax;
        peaks.push(localMax);
      }

      const normalized = peaks.map((p) => Math.max(0.08, Math.min(1, p / maxPeak)));
      if (waveformCache.size >= MAX_WAVEFORM_CACHE) {
        const oldestKey = waveformCache.keys().next().value;
        if (oldestKey) waveformCache.delete(oldestKey);
      }
      waveformCache.set(cacheKey, normalized);
      return normalized;
    } catch (err) {
      console.warn('[HyperDroid Waveform] Decode failed:', err);
      return [];
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  })();

  inFlightRequests.set(cacheKey, job);
  return job;
}
