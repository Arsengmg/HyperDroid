import { describe, expect, it } from 'vitest';
import {
  buildExecutableHtml,
  estimateDurationSec,
  extractAiResponseCode
} from '../aiCodeNormalizer';
import { HYPER_SANDBOX_SCRIPT } from '../hyperSandbox';
import { STARTER_TEMPLATES } from '../../templates';

describe('Engine Overhaul: Input Duration, Viewport Injection & 12s Web Audio Trace', () => {
  it('detects arbitrary short and long-form TOTAL_DURATION without hidden 300s/600s caps', () => {
    const code12s = '<script>const TOTAL_DURATION = 12; console.log(TOTAL_DURATION);</script>';
    expect(estimateDurationSec(code12s)).toBe(12);

    const code30m = '<script>const TOTAL_DURATION = 1800;</script>';
    expect(estimateDurationSec(code30m)).toBe(1800);

    const extracted = extractAiResponseCode(`\`\`\`html\n<!doctype html><html><body><script>const TOTAL_DURATION = 1200;</script></body></html>\n\`\`\``);
    expect(extracted.suggestedDurationSec).toBe(1200);
  });

  it('injects viewport meta, deterministic native flags, and audio capture hooks into buildExecutableHtml', () => {
    const project = {
      ...STARTER_TEMPLATES[0],
      durationSec: 12,
      singleHtml: '<!doctype html><html><head><style>.frame-916{max-width:540px;max-height:960px;width:100%;height:100%;}</style></head><body><div class="frame-916"></div></body></html>'
    };
    const html = buildExecutableHtml(project, HYPER_SANDBOX_SCRIPT, {
      forNativeRender: true,
      vendorOriginPrefix: 'https://appassets.androidplatform.net/vendor/'
    });

    expect(html).toContain('name="viewport"');
    expect(html).toContain('window.__HYPERDROID_NATIVE_RENDER__ = true');
    expect(html).toContain('window.__HYPERDROID_AUDIO_CAPTURE__ = true');
    expect(html).toContain('window.__HYPERDROID_DURATION_SEC__ = 12');
    expect(html).toContain('setDuration(12)');
  });

  it('traces 12s Web Audio triggerBeep (t=0..11s) across 360 deterministic frames with non-zero signal after t=1s', () => {
    const listeners: Record<string, Array<(ev: unknown) => void>> = {};
    const rafCbs: Array<(ts: number) => void> = [];
    const timeouts = new Map<number, unknown>();
    const intervals = new Map<number, unknown>();
    let timerId = 1;

    const fakeDoc = {
      documentElement: { style: { setProperty: () => {}, filter: '' } },
      body: { appendChild: () => {} },
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      elementFromPoint: () => null,
      getAnimations: () => []
    };

    const fakeWin: Record<string, unknown> = {
      __HYPERDROID_NATIVE_RENDER__: true,
      __HYPERDROID_AUDIO_CAPTURE__: true,
      __HYPERDROID_DURATION_SEC__: 12,
      document: fakeDoc,
      console,
      performance: { now: () => 0 },
      requestAnimationFrame: (cb: (ts: number) => void) => {
        rafCbs.push(cb);
        return rafCbs.length;
      },
      cancelAnimationFrame: () => {},
      setTimeout: (fn: unknown) => {
        const id = timerId++;
        timeouts.set(id, fn);
        return id;
      },
      clearTimeout: (id: number) => timeouts.delete(id),
      setInterval: (fn: unknown) => {
        const id = timerId++;
        intervals.set(id, fn);
        return id;
      },
      clearInterval: (id: number) => intervals.delete(id),
      addEventListener: (name: string, fn: (ev: unknown) => void) => {
        if (!listeners[name]) listeners[name] = [];
        listeners[name].push(fn);
      },
      dispatchEvent: () => true,
      parent: null
    };
    fakeWin.window = fakeWin;
    fakeWin.self = fakeWin;

    const FakeCanvas = function () {};
    FakeCanvas.prototype = { getContext: () => null };

    const runner = new Function(
      'window',
      'document',
      'HTMLCanvasElement',
      HYPER_SANDBOX_SCRIPT
    );
    runner(fakeWin, fakeDoc, FakeCanvas);

    // Execute user composition inside the deterministic sandbox
    const userScript = `
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const audio = new AudioCtx();
      function triggerBeep() {
        if (audio.state === 'suspended') audio.resume();
        const now = audio.currentTime;
        const osc = audio.createOscillator();
        const g = audio.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.exponentialRampToValueAtTime(440, now + 0.15);
        g.gain.setValueAtTime(0.001, now);
        g.gain.exponentialRampToValueAtTime(0.3, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.connect(g);
        g.connect(audio.destination);
        osc.start(now);
        osc.stop(now + 0.26);
      }
      triggerBeep();
      window.setInterval(triggerBeep, 1000);
    `;
    const runUser = new Function('window', 'document', userScript);
    runUser(fakeWin, fakeDoc);

    const bridge = fakeWin.__HYPERDROID__ as {
      setFps: (fps: number) => void;
      setDuration: (sec: number) => void;
      renderFrame: (f: number, t: number, id: number, primary: boolean) => void;
      renderCapturedAudioPcmForTest: (dur: number, sr: number) => {
        hasAudio: boolean;
        sampleRate: number;
        totalFrames: number;
        eventCount: number;
        peakAmplitude: number;
        post1sPeakAmplitude: number;
        pcm: Int16Array;
      };
    };

    bridge.setFps(30);
    bridge.setDuration(12);

    // Step through all 360 frames (0.000s .. 11.967s)
    for (let f = 0; f < 360; f++) {
      bridge.renderFrame(f, f / 30, f + 1, true);
      while (rafCbs.length > 0) {
        const cb = rafCbs.shift()!;
        cb((f / 30) * 1000);
      }
    }

    const res = bridge.renderCapturedAudioPcmForTest(12.0, 48000);
    expect(res.hasAudio).toBe(true);
    expect(res.sampleRate).toBe(48000);
    expect(res.totalFrames).toBe(576000);
    expect(res.eventCount).toBe(12);
    expect(res.peakAmplitude).toBeGreaterThan(0.1);
    expect(res.post1sPeakAmplitude).toBeGreaterThan(0.1);

    // Every single second 0..11 must have audible signal > 0.05 amplitude
    for (let sec = 0; sec < 12; sec++) {
      const startSample = sec * 48000 * 2;
      const endSample = (sec + 1) * 48000 * 2;
      let secPeak = 0;
      for (let i = startSample; i < endSample; i++) {
        const v = Math.abs(res.pcm[i]) / 32768;
        if (v > secPeak) secPeak = v;
      }
      expect(secPeak, `Expected non-silent signal at second ${sec}`).toBeGreaterThan(0.05);
    }
  });
});
