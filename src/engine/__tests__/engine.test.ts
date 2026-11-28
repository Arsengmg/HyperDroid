import { describe, expect, it } from 'vitest';
import {
  buildExecutableHtml,
  extractAiResponseCode,
  isOfflineInterceptedUrl,
  parseVariablesSchema,
  rewriteCdnToOfflineVendor
} from '../aiCodeNormalizer';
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
