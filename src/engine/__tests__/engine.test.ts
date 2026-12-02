import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildExecutableHtml,
  classifyAspectRatio,
  detectAspectRatioFromHtml,
  extractAiResponseCode,
  isOfflineInterceptedUrl,
  parseVariablesSchema,
  rewriteCdnToOfflineVendor
} from '../aiCodeNormalizer';
import { buildNativeFrameCapturePayload, getSnapshotDimensions } from '../../services/frameSnapshot';
import { align16, getPresetDimensions, runPreflightAudit } from '../preflightAudit';
import { formatSmpteTimecode, frameToTimeSec, HYPER_SANDBOX_SCRIPT, timeSecToFrame } from '../hyperSandbox';
import { HYPER_SHADERS_SCRIPT } from '../shaderTransitions';
import { generateUniversalAiPrompt } from '../promptGenerator';
import { exportProjectAsZip, importProjectZip, isUnsafeZipPath } from '../zipImporter';
import JSZip from 'jszip';
import { STARTER_TEMPLATES } from '../../templates';
import { DEFAULT_MOTION_BLUR, NEUTRAL_COLOR_GRADE, type DeviceCapabilities, type RenderConfig } from '../../types/project';

describe('aiCodeNormalizer', () => {
  it('extracts single-file HTML from conversational AI markdown reply', () => {
    const raw = [
      'Sure! Here is a smooth GSAP reel for you:',
      '```html',
      '<!doctype html><html><head><script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.7/gsap.min.js"></script></head><body><h1>HELLO</h1><script>gsap.to("h1",{x:100,duration:4});</script></body></html>',
      '```',
      'Let me know if you want changes!'
    ].join('\n');

    const extracted = extractAiResponseCode(raw);
    expect(extracted.codeMode).toBe('single-html');
    expect(extracted.detectedLibraries).toContain('GSAP 3');
    expect(extracted.singleHtml).toContain('gsap.to');
  });

  it('extracts 3-tab HTML + CSS + JS + variables.json blocks', () => {
    const raw = [
      '```html\n<div id="box">{{title}}</div>\n```',
      '```css\n#box { color: #FFB800; }\n```',
      '```js\ngsap.to("#box", { opacity: 1, duration: 2 });\n```',
      '```json\n{"title": "HYPER", "speed": 2}\n```'
    ].join('\n');

    const extracted = extractAiResponseCode(raw);
    expect(extracted.codeMode).toBe('split-tabs');
    expect(extracted.indexHtml).toContain('{{title}}');
    expect(extracted.styleCss).toContain('#FFB800');
    expect(extracted.scriptJs).toContain('gsap.to');
    expect(parseVariablesSchema(extracted.variablesJson)).toHaveLength(2);
  });

  it('maps external CDN URLs to offline vendor paths', () => {
    const cdn = 'https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.7/gsap.min.js';
    expect(isOfflineInterceptedUrl(cdn)).toBe(true);
    const rewritten = rewriteCdnToOfflineVendor(`<script src="${cdn}"></script>`, '/vendor/');
    expect(rewritten).toContain('/vendor/gsap.min.js');
    expect(rewritten).not.toContain('cdnjs.cloudflare.com');
  });

  it('injects hyper-sandbox.js, variables, and offline fonts into executable HTML', () => {
    const tpl = STARTER_TEMPLATES[0];
    const html = buildExecutableHtml(tpl, HYPER_SANDBOX_SCRIPT, {
      forNativeRender: true,
      vendorOriginPrefix: 'https://appassets.androidplatform.net/vendor/'
    });
    expect(html).toContain('data-hyperdroid-sandbox');
    expect(html).toContain('https://appassets.androidplatform.net/vendor/gsap.min.js');
    expect(html).toContain('FRAME LOCKED');
  });

  it('compiles HYPER_SANDBOX_SCRIPT and HYPER_SHADERS_SCRIPT with zero syntax errors', () => {
    expect(() => new Function(HYPER_SANDBOX_SCRIPT)).not.toThrow();
    expect(() => new Function(HYPER_SHADERS_SCRIPT)).not.toThrow();
  });
});

describe('preflightAudit & sandbox timing', () => {
  it('aligns dimensions to 16px macroblocks and formats SMPTE timecodes', () => {
    expect(align16(1080)).toBe(1088);
    expect(align16(1920)).toBe(1920);
    expect(getPresetDimensions('9:16', '720p')).toEqual({ width: 720, height: 1280 });
    expect(frameToTimeSec(30, 30)).toBe(1);
    expect(timeSecToFrame(2.5, 30)).toBe(75);
    expect(formatSmpteTimecode(61.5, 30)).toBe('00:01:01:15');
  });

  it('blocks infinite loops and insufficient storage', () => {
    const project = {
      ...STARTER_TEMPLATES[0],
      singleHtml: '<script>while(true){}</script>'
    };
    const config: RenderConfig = {
      presetId: 'social-pro',
      width: 1088,
      height: 1920,
      fps: 30,
      durationSec: 10,
      bitrateMbps: 12,
      codec: 'h264',
      transparentOverlay: false,
      bgVideoAlias: null,
      bgmAlias: null,
      seed: 1337,
      colorGrade: NEUTRAL_COLOR_GRADE,
      motionBlur: DEFAULT_MOTION_BLUR
    };
    const caps: DeviceCapabilities = {
      isNative: true,
      platform: 'android',
      selectedCodec: 'c2.qti.avc.encoder',
      hardwareAccelerated: true,
      hevcSupported: true,
      maxWidth: 3840,
      maxHeight: 2160,
      freeStorageBytes: 1024,
      totalRamBytes: 8_000_000_000,
      availRamBytes: 3_000_000_000,
      thermalStatus: 'NOMINAL',
      androidSdkInt: 35
    };
    const report = runPreflightAudit(project, config, caps);
    expect(report.canRender).toBe(false);
    expect(report.issues.some((i) => i.code === 'INFINITE_LOOP')).toBe(true);
    expect(report.issues.some((i) => i.code === 'INSUFFICIENT_STORAGE')).toBe(true);
  });
});

describe('promptGenerator & zipImporter', () => {
  it('generates prompt with aspect ratio, duration, and mounted aliases', () => {
    const amvTpl = STARTER_TEMPLATES.find((t) => t.id === 'tpl-amv-overlay')!;
    const project = {
      ...amvTpl,
      mediaAliases: [
        {
          id: 'm1',
          alias: './bg1.mp4',
          fileName: 'bg1.mp4',
          kind: 'video-bg' as const,
          mimeType: 'video/mp4',
          sizeBytes: 1024,
          uri: 'content://mock/bg1'
        }
      ]
    };
    const prompt = generateUniversalAiPrompt(project, {
      includeVariablesSchema: true,
      transparentAmvMode: true,
      includeBeatMarkers: true
    });
    expect(prompt).toContain('9:16');
    expect(prompt).toContain('./bg1.mp4');
    expect(prompt).toContain('background: transparent !important');
  });

  it('round-trips a project ZIP archive and rejects Zip-Slip paths', async () => {
    const zipBlob = await exportProjectAsZip(STARTER_TEMPLATES[0]);
    const file = new File([zipBlob], 'test.hfproj.zip', { type: 'application/zip' });
    const imported = await importProjectZip(file);
    expect(imported.name).toBe(STARTER_TEMPLATES[0].name);
    expect(imported.singleHtml).toContain('{{headline}}');
    expect(imported.variablesJson).toContain('FRAME LOCKED');

    expect(isUnsafeZipPath('../../evil.txt')).toBe(true);
    expect(isUnsafeZipPath('/etc/passwd')).toBe(true);
    expect(isUnsafeZipPath('C:\\Windows\\system32')).toBe(true);
    expect(isUnsafeZipPath('assets/bg1.mp4')).toBe(false);

    const badZip = new JSZip();
    badZip.file('sub/../../../evil.txt', 'nope');
    const badBlob = await badZip.generateAsync({ type: 'blob' });
    const badFile = new File([badBlob], 'bad.zip', { type: 'application/zip' });
    await expect(importProjectZip(badFile)).rejects.toThrow();
  });
});

describe('Offline 3D / Three.js & GSAP hardening', () => {
  it('rewrites r160+ Three.js and GSAP CDNs, strips SRI/module/defer, and leaves addon paths alone', () => {
    const html = [
      '<script type="module" src="https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js" integrity="sha384-abc" crossorigin="anonymous" defer></script>',
      '<script async src="https://unpkg.com/gsap@3.12.5" integrity="sha384-def"></script>',
      '<script type="module" src="https://unpkg.com/three@0.160.0/examples/jsm/controls/OrbitControls.js"></script>'
    ].join('\n');

    const rewritten = rewriteCdnToOfflineVendor(html, '/vendor/');
    expect(rewritten).toContain('<script src="/vendor/three.min.js"></script>');
    expect(rewritten).toContain('<script src="/vendor/gsap.min.js"></script>');
    expect(rewritten).toContain('examples/jsm/controls/OrbitControls.js');
    expect(rewritten).not.toContain('integrity=');
    expect(rewritten).not.toContain('defer');
    expect(rewritten).not.toContain('async');
    expect(isOfflineInterceptedUrl('https://unpkg.com/three@0.160.0/examples/jsm/controls/OrbitControls.js')).toBe(false);
    expect(isOfflineInterceptedUrl('https://unpkg.com/three@0.160.0')).toBe(true);
  });

  it('rewrites inline ES module imports and auto-injects three.min.js / gsap.min.js when missing', () => {
    const project = {
      ...STARTER_TEMPLATES[0],
      singleHtml: [
        '<!doctype html><html><head></head><body>',
        '<script type="module">',
        "import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';",
        "import { Power2 as P2 } from 'gsap';",
        'const scene = new THREE.Scene(); gsap.to(scene, { duration: 1 });',
        '</script></body></html>'
      ].join('\n')
    };

    const html = buildExecutableHtml(project, HYPER_SANDBOX_SCRIPT, {
      forNativeRender: false,
      vendorOriginPrefix: '/vendor/'
    });
    expect(html).toContain('const THREE = window.THREE;');
    expect(html).toContain('const { Power2: P2 } = window.gsap;');
    expect(html).toContain('<script data-hyperdroid-vendor="three" src="/vendor/three.min.js"></script>');
    expect(html).toContain('<script data-hyperdroid-vendor="gsap" src="/vendor/gsap.min.js"></script>');
  });

  it('forces preserveDrawingBuffer: true, invokes window.__seek(0), and defers HYPER_SEEK until window.load', () => {
    const listeners: Record<string, Array<(ev: unknown) => void>> = {};
    const messages: unknown[] = [];
    const seekCalls: number[] = [];
    let capturedAttrs: Record<string, unknown> | undefined;

    const fakeDoc = {
      readyState: 'loading',
      documentElement: { style: { setProperty: () => {}, filter: '' } },
      body: { appendChild: () => {} },
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      elementFromPoint: () => null,
      getAnimations: () => []
    };

    const fakeWin: Record<string, unknown> = {
      __HYPERDROID_NATIVE_RENDER__: false,
      __HYPERDROID_DURATION_SEC__: 10,
      document: fakeDoc,
      console,
      performance: { now: () => 0 },
      requestAnimationFrame: (cb: (ts: number) => void) => {
        cb(0);
        return 1;
      },
      cancelAnimationFrame: () => {},
      setTimeout: (fn: () => void) => {
        void fn;
        return 1;
      },
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      addEventListener: (name: string, fn: (ev: unknown) => void) => {
        if (!listeners[name]) listeners[name] = [];
        listeners[name].push(fn);
      },
      dispatchEvent: () => true,
      parent: {
        postMessage: (msg: unknown) => messages.push(msg)
      },
      __seek: (t: number) => {
        seekCalls.push(t);
      }
    };
    fakeWin.window = fakeWin;
    fakeWin.self = fakeWin;
    fakeWin.parent !== fakeWin;

    const FakeCanvas = function () {};
    FakeCanvas.prototype = {
      getContext: (_type: string, attrs?: Record<string, unknown>) => {
        capturedAttrs = attrs;
        return { finish: () => {} };
      }
    };

    new Function('window', 'document', 'HTMLCanvasElement', HYPER_SANDBOX_SCRIPT)(
      fakeWin,
      fakeDoc,
      FakeCanvas
    );

    const canvasInstance = new (FakeCanvas as unknown as new () => {
      getContext: (t: string, a?: Record<string, unknown>) => unknown;
    })();
    canvasInstance.getContext('webgl2', { preserveDrawingBuffer: false, antialias: true });
    expect(capturedAttrs?.preserveDrawingBuffer).toBe(true);
    expect(capturedAttrs?.antialias).toBe(true);

    // Send HYPER_SEEK before window.load — must defer, not invoke __seek prematurely
    listeners.message?.forEach((fn) =>
      fn({ data: { type: 'HYPER_SEEK', timeSec: 0, fps: 30, seed: 1, resetSeed: true } })
    );
    expect(seekCalls).toEqual([]);

    // Now fire window.load — queued seek executes immediately
    fakeDoc.readyState = 'complete';
    listeners.load?.forEach((fn) => fn({}));
    expect(seekCalls).toEqual([0]);
    expect(messages.some((m) => (m as { type?: string }).type === 'HYPER_SEEK_ACK')).toBe(true);
  });

  it('provides synchronous UMD global window.THREE (r147) in public/vendor/three.min.js', () => {
    const threePath = path.resolve(process.cwd(), 'public', 'vendor', 'three.min.js');
    const code = fs.readFileSync(threePath, 'utf8');
    expect(code.length).toBeGreaterThan(50_000);

    const scope: Record<string, unknown> = {};
    scope.window = scope;
    scope.self = scope;
    scope.globalThis = scope;
    new Function('globalThis', 'self', 'window', code).call(scope, scope, scope, scope);
    const three = scope.THREE as { REVISION?: string; WebGLRenderer?: unknown } | undefined;
    expect(three).toBeDefined();
    expect(three?.REVISION).toBe('147');
    expect(typeof three?.WebGLRenderer).toBe('function');
  });
});

describe('Aspect Ratio & Export Dimension Locking (16:9 / 9:16 / 1:1)', () => {
  it('maps getPresetDimensions accurately without portrait fallback', () => {
    expect(getPresetDimensions('9:16', '720p')).toEqual({ width: 720, height: 1280 });
    expect(getPresetDimensions('9:16', '1080p')).toEqual({ width: 1080, height: 1920 });
    expect(getPresetDimensions('16:9', '720p')).toEqual({ width: 1280, height: 720 });
    expect(getPresetDimensions('16:9', '1080p')).toEqual({ width: 1920, height: 1080 });
    expect(getPresetDimensions('1:1', '720p')).toEqual({ width: 720, height: 720 });
    expect(getPresetDimensions('1:1', '1080p')).toEqual({ width: 1080, height: 1080 });
  });

  it('auto-detects aspect ratio from hyperdroid meta tags, CSS aspect-ratio, and explicit canvas sizes', () => {
    expect(classifyAspectRatio(1920, 1080)).toBe('16:9');
    expect(classifyAspectRatio(1080, 1920)).toBe('9:16');
    expect(classifyAspectRatio(1080, 1080)).toBe('1:1');

    expect(
      detectAspectRatioFromHtml('<!doctype html><html><head><meta name="hyperdroid-aspect" content="16:9"></head></html>')
    ).toBe('16:9');
    expect(
      detectAspectRatioFromHtml('<!doctype html><html><head><meta content="1280x720" name="hyperdroid-resolution"></head></html>')
    ).toBe('16:9');
    expect(
      detectAspectRatioFromHtml('<!doctype html><html><head><meta name="hyperdroid-resolution" content="1080x1080"></head></html>')
    ).toBe('1:1');
    expect(
      detectAspectRatioFromHtml('<style>.stage { aspect-ratio: 16 / 9; }</style>')
    ).toBe('16:9');
    expect(
      detectAspectRatioFromHtml('<canvas width="1920" height="1080"></canvas>')
    ).toBe('16:9');

    // Small icon sizes (< 240px) must NOT false-trigger aspect detection
    expect(
      detectAspectRatioFromHtml('<svg width="24" height="24"></svg>')
    ).toBeNull();

    const extracted = extractAiResponseCode(
      '```html\n<!doctype html><html><head><meta name="hyperdroid-resolution" content="1920x1080"></head><body><h1>16:9</h1></body></html>\n```'
    );
    expect(extracted.suggestedAspectRatio).toBe('16:9');
  });
});

describe('Native PNG Snapshot Payload & Dimensions', () => {
  it('builds exact native captureFramePng payload matching project aspect ratio and timeline clock', () => {
    expect(getSnapshotDimensions('16:9')).toEqual({ width: 1920, height: 1080 });
    expect(getSnapshotDimensions('9:16')).toEqual({ width: 1080, height: 1920 });
    expect(getSnapshotDimensions('1:1')).toEqual({ width: 1080, height: 1080 });

    const base = STARTER_TEMPLATES[0];
    const landscapeProject = {
      ...base,
      name: '3D Orbital Demo',
      aspectRatio: '16:9' as const,
      fps: 60,
      durationSec: 12
    };
    const payload = buildNativeFrameCapturePayload(landscapeProject, 4.25);
    expect(payload.width).toBe(1920);
    expect(payload.height).toBe(1080);
    expect(payload.aspectRatio).toBe('16:9');
    expect(payload.currentTimeSec).toBe(4.25);
    expect(payload.fps).toBe(60);
    expect(payload.durationSec).toBe(12);
    expect(payload.fileName).toBe('3D_Orbital_Demo_4_25s.png');
    expect(payload.htmlContent).toContain('https://appassets.androidplatform.net/vendor/');

    // Clamps out-of-range time cleanly
    expect(buildNativeFrameCapturePayload(landscapeProject, 99).currentTimeSec).toBe(12);
    expect(buildNativeFrameCapturePayload(landscapeProject, -2).currentTimeSec).toBe(0);
  });

  it('keeps preflight totalFrames finite and blocks zero/NaN duration or fps', () => {
    const project = STARTER_TEMPLATES[0];
    const baseCaps: DeviceCapabilities = {
      isNative: true,
      platform: 'android',
      selectedCodec: 'c2.qti.avc.encoder',
      hardwareAccelerated: true,
      hevcSupported: true,
      maxWidth: 3840,
      maxHeight: 2160,
      freeStorageBytes: 10_000_000_000,
      totalRamBytes: 12_000_000_000,
      availRamBytes: 5_000_000_000,
      thermalStatus: 'NOMINAL',
      androidSdkInt: 35
    };
    const zeroDurConfig: RenderConfig = {
      presetId: 'social-pro',
      width: 1920,
      height: 1080,
      fps: 0,
      durationSec: 0,
      bitrateMbps: 12,
      codec: 'h264',
      transparentOverlay: false,
      bgVideoAlias: null,
      bgmAlias: null,
      seed: 1,
      colorGrade: NEUTRAL_COLOR_GRADE,
      motionBlur: DEFAULT_MOTION_BLUR
    };
    const r0 = runPreflightAudit(project, zeroDurConfig, baseCaps);
    expect(r0.totalFrames).toBe(0);
    expect(Number.isFinite(r0.totalFrames)).toBe(true);
    expect(r0.canRender).toBe(false);

    const badFpsReport = runPreflightAudit(project, { ...zeroDurConfig, durationSec: 5, fps: 0 }, baseCaps);
    expect(badFpsReport.totalFrames).toBe(0);
    expect(badFpsReport.canRender).toBe(false);
    expect(badFpsReport.issues.some((i) => i.code === 'FPS_RANGE')).toBe(true);
  });

  it('uses gl.finish() only on frame 0 warmup and gl.flush() on steady-state frames and HYPER_SEEK', async () => {
    let finishCalls = 0;
    let flushCalls = 0;
    const listeners: Record<string, Array<(ev: unknown) => void>> = {};

    const fakeDoc: Record<string, unknown> = {
      readyState: 'loading',
      fonts: null,
      createElement: () => ({ style: {} }),
      head: { appendChild: () => {} },
      body: { appendChild: () => {} },
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      elementFromPoint: () => null,
      getAnimations: () => []
    };

    const fakeWin: Record<string, unknown> = {
      __HYPERDROID_NATIVE_RENDER__: true,
      __HYPERDROID_DURATION_SEC__: 10,
      document: fakeDoc,
      console,
      performance: { now: () => 0 },
      requestAnimationFrame: (cb: (ts: number) => void) => {
        cb(0);
        return 1;
      },
      cancelAnimationFrame: () => {},
      setTimeout: (fn: () => void) => {
        void fn;
        return 1;
      },
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      addEventListener: (name: string, fn: (ev: unknown) => void) => {
        if (!listeners[name]) listeners[name] = [];
        listeners[name].push(fn);
      },
      dispatchEvent: () => true,
      parent: { postMessage: () => {} },
      HyperDroidNative: { onFrameReady: () => {}, onDurationDetected: () => {} }
    };
    fakeWin.window = fakeWin;
    fakeWin.self = fakeWin;

    const FakeCanvas = function () {};
    FakeCanvas.prototype = {
      getContext: () => ({
        finish: () => { finishCalls += 1; },
        flush: () => { flushCalls += 1; }
      })
    };

    new Function('window', 'document', 'HTMLCanvasElement', HYPER_SANDBOX_SCRIPT)(
      fakeWin,
      fakeDoc,
      FakeCanvas
    );

    const canvas = new (FakeCanvas as unknown as new () => { getContext: (t: string) => unknown })();
    canvas.getContext('webgl2');

    fakeDoc.readyState = 'complete';
    listeners.load?.forEach((fn) => fn({}));

    const api = fakeWin.__HYPERDROID__ as {
      renderFrame: (idx: number, t: number, id: number, primary: boolean) => void;
    };

    api.renderFrame(0, 0, 1, true);
    await Promise.resolve();
    await Promise.resolve();
    expect(finishCalls).toBe(1);
    expect(flushCalls).toBe(0);

    api.renderFrame(1, 1 / 30, 2, true);
    await Promise.resolve();
    await Promise.resolve();
    expect(finishCalls).toBe(1);
    expect(flushCalls).toBe(1);

    listeners.message?.forEach((fn) =>
      fn({ data: { type: 'HYPER_SEEK', timeSec: 1.5, fps: 30, seed: 1, resetSeed: false } })
    );
    expect(finishCalls).toBe(1);
    expect(flushCalls).toBe(2);
  });
});
