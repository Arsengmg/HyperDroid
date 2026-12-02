import { describe, expect, it, vi, afterEach } from 'vitest';
import JSZip from 'jszip';
import { buildExecutableHtml, composeSplitToSingleHtml, extractAiResponseCode, rewriteCdnToOfflineVendor } from '../aiCodeNormalizer';
import { HYPER_SANDBOX_SCRIPT } from '../hyperSandbox';
import { HYPER_SHADERS_SCRIPT } from '../shaderTransitions';
import { autoFixHyperframesContract } from '../hyperframesLinter';
import { discoverGeminiModels, generateWithFallbackQueue } from '../../services/geminiClient';
import { importProjectZip, isUnsafeZipPath } from '../zipImporter';
import { runPreflightAudit } from '../preflightAudit';
import { splitClipInHtml, patchClipTimingInHtml } from '../hyperframesContract';
import { selectActiveProject, useStudioStore } from '../../store/useStudioStore';
import { STARTER_TEMPLATES } from '../../templates';
import { DEFAULT_MOTION_BLUR, NEUTRAL_COLOR_GRADE, type DeviceCapabilities, type RenderConfig } from '../../types/project';

describe('Security & Edge-Case Hardening', () => {
  it('handles empty AI paste and broken HTML/JS cleanly without throwing', () => {
    const empty = extractAiResponseCode('   ');
    expect(empty.singleHtml).toContain('HyperDroid Stage');

    const broken = extractAiResponseCode('<div id="x">unclosed <script>const a = ;</script>');
    expect(broken.codeMode).toBe('single-html');
    expect(broken.singleHtml).toContain('unclosed');
  });

  it('clamps extreme project names, NaN FPS/duration, and invalid time seeks in store', () => {
    const store = useStudioStore.getState();
    const hugeName = 'A'.repeat(400);
    store.createFromAiPaste('<div>Hello</div>', hugeName);

    let active = selectActiveProject(useStudioStore.getState());
    expect(active.name.length).toBeLessThanOrEqual(120);

    store.updateActiveProject({ fps: Number.NaN, durationSec: 1800 });
    active = selectActiveProject(useStudioStore.getState());
    expect(active.fps).toBeGreaterThanOrEqual(1);
    expect(active.fps).toBeLessThanOrEqual(60);
    expect(active.durationSec).toBe(1800);

    store.updateActiveProject({ durationSec: -5 });
    active = selectActiveProject(useStudioStore.getState());
    expect(active.durationSec).toBeGreaterThanOrEqual(0.5);

    store.setCurrentTimeSec(Number.NaN);
    expect(Number.isFinite(useStudioStore.getState().currentTimeSec)).toBe(true);
    expect(useStudioStore.getState().currentTimeSec).toBe(0);
  });

  it('guards 0-second clip timing and out-of-bounds split cleanly', () => {
    const html = '<div id="clip-a" class="clip" data-start="1.00" data-duration="2.00">Hi</div>';
    const clamped = patchClipTimingInHtml(html, 'clip-a', -5, 0);
    expect(clamped).toContain('data-duration="0.20"');

    // Splitting outside clip bounds returns original HTML unchanged
    expect(splitClipInHtml(html, 'clip-a', 0.1)).toBe(html);
    expect(splitClipInHtml(html, 'clip-a', 1.05)).toBe(html);
  });

  it('rejects path traversal (including encoded/null bytes), empty ZIPs, and oversized entry counts', async () => {
    expect(isUnsafeZipPath('../secret.txt')).toBe(true);
    expect(isUnsafeZipPath('foo/%2e%2e/secret.txt')).toBe(true);
    expect(isUnsafeZipPath('assets/good.png\u0000.txt')).toBe(true);
    expect(isUnsafeZipPath('assets/safe.mp3')).toBe(false);

    const emptyZip = new JSZip();
    const emptyBlob = await emptyZip.generateAsync({ type: 'blob' });
    await expect(importProjectZip(new File([emptyBlob], 'empty.zip'))).rejects.toThrow(/no usable project files/i);

    const manyZip = new JSZip();
    for (let i = 0; i <= 205; i += 1) {
      manyZip.file(`f_${i}.txt`, 'x');
    }
    const manyBlob = await manyZip.generateAsync({ type: 'blob' });
    await expect(importProjectZip(new File([manyBlob], 'bomb.zip'))).rejects.toThrow(/exceeds safety limit/i);
  });

  it('keeps 1080x1920 non-blocking informational-only in preflight audit', () => {
    const project = STARTER_TEMPLATES[0];
    const config: RenderConfig = {
      presetId: 'social-pro',
      width: 1080,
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
      freeStorageBytes: 10_000_000_000,
      totalRamBytes: 12_000_000_000,
      availRamBytes: 5_000_000_000,
      thermalStatus: 'NOMINAL',
      androidSdkInt: 35
    };
    const report = runPreflightAudit(project, config, caps);
    expect(report.canRender).toBe(true);
    const alignIssue = report.issues.find((i) => i.code === 'ALIGN_16');
    expect(alignIssue?.severity).toBe('warn');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('escapes script breakout characters in inline JSON and injects restrictive CSP meta', () => {
    const project = {
      ...STARTER_TEMPLATES[0],
      variablesJson: JSON.stringify({ headline: '</script><script>alert(1)</script>' }),
      mediaAliases: [
        {
          id: 'm1',
          alias: './a</script>.mp3',
          fileName: 'a.mp3',
          kind: 'audio-bgm' as const,
          mimeType: 'audio/mpeg',
          sizeBytes: 100,
          uri: 'content://com.android.providers.media.documents/document/audio%3A1'
        }
      ]
    };

    const html = buildExecutableHtml(project, HYPER_SANDBOX_SCRIPT, {
      forNativeRender: false,
      vendorOriginPrefix: 'https://localhost/vendor/'
    });
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("connect-src 'self' blob: data: https://localhost");
    expect(html).not.toContain('</script><script>alert(1)</script>');
    expect(html).toContain('\\u003c/script\\u003e');
  });

  it('sends Gemini API key in x-goog-api-key header instead of URL query string', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        models: [
          {
            name: 'models/gemini-2.5-flash',
            displayName: 'Gemini 2.5 Flash',
            supportedGenerationMethods: ['generateContent']
          }
        ],
        candidates: [{ content: { parts: [{ text: '<html></html>' }] } }],
        usageMetadata: { totalTokenCount: 10 }
      })
    });
    vi.stubGlobal('fetch', fetchMock);

    await discoverGeminiModels('  demo-header-secret-key  ');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [modelsUrl, modelsInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(modelsUrl).not.toContain('key=');
    expect(modelsUrl).not.toContain('demo-header-secret-key');
    expect((modelsInit.headers as Record<string, string>)['x-goog-api-key']).toBe('demo-header-secret-key');

    await generateWithFallbackQueue({
      apiKey: 'demo-header-secret-key',
      modelQueue: ['gemini-2.5-flash'],
      systemInstruction: 'sys',
      userPrompt: 'usr'
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [genUrl, genInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(genUrl).not.toContain('key=');
    expect(genUrl).not.toContain('demo-header-secret-key');
    expect((genInit.headers as Record<string, string>)['x-goog-api-key']).toBe('demo-header-secret-key');
  });

  it('prevents <!-- <head> --> CSP bypass and excludes https:/http: from img-src (#2)', () => {
    const project = {
      ...STARTER_TEMPLATES[0],
      codeMode: 'single-html' as const,
      singleHtml: '<!-- <head> --><!doctype html><html><head><title>X</title></head><body><header>Hi</header></body></html>'
    };
    const html = buildExecutableHtml(project, HYPER_SANDBOX_SCRIPT, {
      forNativeRender: false,
      vendorOriginPrefix: 'https://localhost/vendor/'
    });
    expect(html.startsWith('<!-- <head> --><!doctype html><html><head>\n<meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(html).not.toContain('https: http:');
    expect(html).toContain("img-src 'self' data: blob: https://localhost;");
  });

  it('emits real newline escapes in HYPER_SHADERS_SCRIPT and keeps valid GLSL (#3)', () => {
    expect(HYPER_SHADERS_SCRIPT).toContain("].join('\\n')");
    expect(HYPER_SHADERS_SCRIPT).not.toContain("].join('\\\\n')");
  });

  it('preserves live blob: mediaAliases on importProject (#7)', () => {
    const store = useStudioStore.getState();
    const imported = {
      ...STARTER_TEMPLATES[0],
      id: 'proj-zip-blob',
      mediaAliases: [
        {
          id: 'm-blob',
          alias: './bgm.mp3',
          fileName: 'bgm.mp3',
          kind: 'audio-bgm' as const,
          mimeType: 'audio/mpeg',
          sizeBytes: 1234,
          uri: 'blob:http://localhost/abc-123'
        }
      ]
    };
    store.importProject(imported);
    const active = selectActiveProject(useStudioStore.getState());
    expect(active.mediaAliases).toHaveLength(1);
    expect(active.mediaAliases[0].uri).toBe('blob:http://localhost/abc-123');
  });

  it('avoids $ replacement corruption, preserves lottie.json, and syncs codeMode (#14)', () => {
    const project = {
      ...STARTER_TEMPLATES[0],
      codeMode: 'single-html' as const,
      singleHtml: '<!doctype html><html><head></head><body><div id="p">{{price}}</div></body></html>',
      variablesJson: JSON.stringify({ price: "$100 $& $'" })
    };
    const html = buildExecutableHtml(project, HYPER_SANDBOX_SCRIPT);
    expect(html).toContain("$100 $&amp; $'");
    expect(composeSplitToSingleHtml('<div></div>', 'body{}', "const x = '$& $$ $1';")).toContain("const x = '$& $$ $1';");
    expect(rewriteCdnToOfflineVendor('<script>const u = "https://cdn.example.com/lottie.json";</script>', '/vendor/')).toContain('lottie.json');

    const store = useStudioStore.getState();
    store.updateActiveProject(
      { codeMode: 'split-tabs', singleHtml: '', indexHtml: '<div id="x">Hi</div>', styleCss: '.a{color:red}', scriptJs: 'const n = 1;' },
      { recordHistory: false }
    );
    store.setCodeMode('single-html');
    expect(selectActiveProject(useStudioStore.getState()).singleHtml).toContain('.a{color:red}');
    store.updateActiveProject({ indexHtml: '', styleCss: '', scriptJs: '' }, { recordHistory: false });
    store.setCodeMode('split-tabs');
    expect(selectActiveProject(useStudioStore.getState()).styleCss).toContain('.a{color:red}');
  });

  it('preserves self-closing tags in HF002 auto-fix (#19)', () => {
    const project = {
      ...STARTER_TEMPLATES[0],
      codeMode: 'single-html' as const,
      singleHtml: '<html><body><img class="clip" src="./hero.png" /></body></html>'
    };
    const patch = autoFixHyperframesContract(project);
    expect(patch.singleHtml).toContain('data-start="0"');
    expect(patch.singleHtml).toMatch(/<img[^>]*\bdata-duration="[^"]*"\s*\/>/);
  });
});
