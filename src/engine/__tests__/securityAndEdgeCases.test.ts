import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { extractAiResponseCode } from '../aiCodeNormalizer';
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
});
