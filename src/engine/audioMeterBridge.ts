interface MeterRig {
  ctx: AudioContext;
  analyserL: AnalyserNode;
  analyserR: AnalyserNode;
  bufL: Float32Array<ArrayBuffer>;
  bufR: Float32Array<ArrayBuffer>;
}

const elementRigs = new WeakMap<HTMLAudioElement, MeterRig>();
let activeAudioElement: HTMLAudioElement | null = null;

/**
 * Registers the live preview HTMLAudioElement and attaches a Web Audio stereo analyser once.
 */
export function registerPreviewAudioElement(el: HTMLAudioElement | null): void {
  if (activeAudioElement && activeAudioElement !== el) {
    const oldRig = elementRigs.get(activeAudioElement);
    if (oldRig) {
      void oldRig.ctx.close().catch((err) => {
        console.warn('[HyperDroid Meter] Failed closing previous AudioContext:', err);
      });
      elementRigs.delete(activeAudioElement);
    }
  }
  activeAudioElement = el;
  if (!el || elementRigs.has(el)) return;
  if (typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const source = ctx.createMediaElementSource(el);
    const splitter = ctx.createChannelSplitter(2);
    const analyserL = ctx.createAnalyser();
    const analyserR = ctx.createAnalyser();
    analyserL.fftSize = 256;
    analyserR.fftSize = 256;

    source.connect(splitter);
    splitter.connect(analyserL, 0);
    splitter.connect(analyserR, 1);
    source.connect(ctx.destination);

    elementRigs.set(el, {
      ctx,
      analyserL,
      analyserR,
      bufL: new Float32Array(new ArrayBuffer(analyserL.fftSize * 4)),
      bufR: new Float32Array(new ArrayBuffer(analyserR.fftSize * 4))
    });
  } catch (err) {
    if (ctx) {
      void ctx.close().catch(() => {});
    }
    console.warn('[HyperDroid Meter] Analyser init deferred:', err);
  }
}

export function resumePreviewAudioContext(): void {
  if (!activeAudioElement) return;
  const rig = elementRigs.get(activeAudioElement);
  if (rig && rig.ctx.state === 'suspended') {
    void rig.ctx.resume().catch((err) => {
      console.warn('[HyperDroid Meter] AudioContext resume deferred:', err);
    });
  }
}

function rmsToDb(buf: Float32Array<ArrayBuffer>): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i += 1) {
    const v = buf[i];
    sum += v * v;
  }
  const rms = Math.sqrt(sum / Math.max(1, buf.length));
  if (rms <= 0.0001) return -60;
  return Math.max(-60, Math.min(3, 20 * Math.log10(rms)));
}

/**
 * Returns calibrated L/R dB levels from the live preview audio stream, or -60 dB at rest.
 */
export function readStereoMeterDb(isPlaying: boolean, isMuted: boolean, masterGainDb: number): { leftDb: number; rightDb: number } {
  if (!isPlaying || isMuted || !activeAudioElement) {
    return { leftDb: -60, rightDb: -60 };
  }
  const rig = elementRigs.get(activeAudioElement);
  if (!rig) {
    return { leftDb: -60, rightDb: -60 };
  }
  rig.analyserL.getFloatTimeDomainData(rig.bufL);
  rig.analyserR.getFloatTimeDomainData(rig.bufR);
  const boost = Math.max(-24, Math.min(6, masterGainDb));
  return {
    leftDb: Math.max(-60, Math.min(3, rmsToDb(rig.bufL) + boost)),
    rightDb: Math.max(-60, Math.min(3, rmsToDb(rig.bufR) + boost))
  };
}
