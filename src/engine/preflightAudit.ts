import type {
  AspectRatioId,
  DeviceCapabilities,
  HyperProject,
  PreflightIssue,
  PreflightReport,
  RenderConfig
} from '../types/project';
import {
  analyzeLibrariesAndUrls,
  extractLocalAliases,
  isOfflineInterceptedUrl
} from './aiCodeNormalizer';
import { stripCommentsAndStringsForLoopScan } from './hyperframesLinter';

export function align16(value: number): number {
  const safe = Math.max(16, Math.round(value));
  return Math.round(safe / 16) * 16;
}

export function getPresetDimensions(aspect: AspectRatioId, tier: '720p' | '1080p'): { width: number; height: number } {
  const shortEdge = tier === '720p' ? 720 : 1080;
  switch (aspect) {
    case '9:16':
      return tier === '720p' ? { width: 720, height: 1280 } : { width: 1080, height: 1920 };
    case '16:9':
      return tier === '720p' ? { width: 1280, height: 720 } : { width: 1920, height: 1080 };
    case '21:9':
      return tier === '720p' ? { width: 1680, height: 720 } : { width: 2520, height: 1080 };
    case '1:1':
      return { width: shortEdge, height: shortEdge };
  }
}

export function estimateOutputBytes(config: RenderConfig): number {
  const safeBitrate = Number.isFinite(config.bitrateMbps) && config.bitrateMbps > 0 ? config.bitrateMbps : 8;
  const safeDur = Number.isFinite(config.durationSec) && config.durationSec > 0 ? config.durationSec : 1;
  const totalBitsPerSec = safeBitrate * 1_000_000 + 256_000;
  return Math.ceil((totalBitsPerSec / 8) * Math.max(1, safeDur) * 1.05);
}

export function runPreflightAudit(
  project: HyperProject,
  config: RenderConfig,
  caps: DeviceCapabilities
): PreflightReport {
  const issues: PreflightIssue[] = [];
  const sourceCode =
    project.codeMode === 'single-html'
      ? project.singleHtml
      : `${project.indexHtml}\n${project.styleCss}\n${project.scriptJs}`;

  const alignedWidth = align16(config.width);
  const alignedHeight = align16(config.height);
  const safeDuration = Number.isFinite(config.durationSec) && config.durationSec > 0 ? config.durationSec : 0;
  const safeFps = Number.isFinite(config.fps) && config.fps > 0 ? config.fps : 0;
  const totalFrames = safeDuration > 0 && safeFps > 0 ? Math.max(1, Math.round(safeDuration * safeFps)) : 0;
  const estimatedBytes = estimateOutputBytes(config);

  // 1. Duration & FPS validation (supports arbitrary short and long-form durations >= 0.5s)
  if (!Number.isFinite(config.durationSec) || config.durationSec < 0.5) {
    issues.push({
      id: 'dur-bounds',
      severity: 'block',
      code: 'DURATION_RANGE',
      title: 'Invalid render duration',
      detail: `Duration is ${config.durationSec}s. Minimum duration is 0.5s.`,
      actionHint: 'Adjust project duration in settings.'
    });
  } else if (!Number.isFinite(config.fps) || config.fps < 1 || config.fps > 60) {
    issues.push({
      id: 'fps-bounds',
      severity: 'block',
      code: 'FPS_RANGE',
      title: 'Invalid render FPS',
      detail: `FPS is ${config.fps}. Supported native FPS range is 1–60.`,
      actionHint: 'Select a valid FPS (24/30/60).'
    });
  } else if (
    !Number.isFinite(config.width) ||
    !Number.isFinite(config.height) ||
    config.width < 16 ||
    config.height < 16 ||
    config.width > 4096 ||
    config.height > 4096
  ) {
    issues.push({
      id: 'res-bounds',
      severity: 'block',
      code: 'RESOLUTION_RANGE',
      title: 'Invalid render resolution',
      detail: `Resolution ${config.width}x${config.height} is outside the 16..4096px encoder range.`,
      actionHint: 'Adjust output width and height within 16..4096px.'
    });
  } else if (
    caps.isNative &&
    caps.maxWidth > 0 &&
    caps.maxHeight > 0 &&
    (config.width > caps.maxWidth || config.height > caps.maxHeight)
  ) {
    issues.push({
      id: 'res-device-cap',
      severity: 'warn',
      code: 'DEVICE_RESOLUTION_CAP',
      title: 'Exceeds probed device encoder limit',
      detail: `${config.width}x${config.height} exceeds probed ${caps.maxWidth}x${caps.maxHeight}. Device fallback encoder may be required.`,
      actionHint: 'Use 1080p/720p or swap to an aspect ratio within hardware limits.'
    });
  } else {
    issues.push({
      id: 'dur-ok',
      severity: 'pass',
      code: 'DURATION_OK',
      title: 'Timeline bounds valid',
      detail: `${config.durationSec.toFixed(1)}s at ${config.fps} fps (${totalFrames} deterministic frames).`
    });
  }

  // 2. 16px Macroblock Alignment check (informational only; output dimensions are preserved as requested)
  if (config.width % 16 !== 0 || config.height % 16 !== 0) {
    issues.push({
      id: 'align-16',
      severity: 'warn',
      code: 'ALIGN_16',
      title: 'Info resolusi standar',
      detail: `Resolusi ${config.width}x${config.height} siap dirender apa adanya tanpa diubah diam-diam.`
    });
  } else {
    issues.push({
      id: 'align-ok',
      severity: 'pass',
      code: 'ALIGN_16_OK',
      title: '16px encoder alignment verified',
      detail: `${config.width}x${config.height} aligns cleanly on 16px macroblock boundaries.`
    });
  }

  // 3. Infinite loop / blocking UI guard
  const loopScanSource = stripCommentsAndStringsForLoopScan(sourceCode);
  if (/\bwhile\s*\(\s*true\s*\)|\bfor\s*\(\s*;\s*;\s*\)/.test(loopScanSource)) {
    const hasExit = /\b(?:break|return|yield|await)\b/.test(loopScanSource);
    issues.push({
      id: 'inf-loop',
      severity: hasExit ? 'warn' : 'block',
      code: 'INFINITE_LOOP',
      title: 'Unbounded loop detected',
      detail: 'Code contains while(true) or for(;;) which will stall the 5000ms render watchdog if it never exits.',
      actionHint: 'Replace infinite loops with requestAnimationFrame or GSAP timelines.'
    });
  }

  if (/\b(alert|confirm|prompt)\s*\(/.test(sourceCode)) {
    issues.push({
      id: 'blocking-dialog',
      severity: 'warn',
      code: 'BLOCKING_DIALOG',
      title: 'Browser dialog call found',
      detail: 'Calls to alert/confirm/prompt cannot pause an offline headless render.',
      actionHint: 'Remove dialog calls from animation code.'
    });
  }

  // 4. Local Media Alias Audit
  const referencedAliases = extractLocalAliases(sourceCode);
  const attachedSet = new Set(project.mediaAliases.map((m) => m.alias));
  const missingAliases = referencedAliases.filter((a) => !attachedSet.has(a));

  if (missingAliases.length > 0) {
    issues.push({
      id: 'missing-alias',
      severity: 'warn',
      code: 'MISSING_MEDIA_ALIAS',
      title: 'Referenced local media alias not attached',
      detail: `Code references ${missingAliases.join(', ')} which is not mapped in Media Alias Manager.`,
      actionHint: 'Attach matching local files in the Media Bay or remove unused references.'
    });
  } else if (referencedAliases.length > 0) {
    issues.push({
      id: 'alias-ok',
      severity: 'pass',
      code: 'MEDIA_ALIASES_OK',
      title: 'All referenced local aliases attached',
      detail: `${referencedAliases.length} local media reference(s) resolved.`
    });
  }

  // 5. Layer 0 Transparent Overlay check
  if (config.transparentOverlay && !config.bgVideoAlias) {
    issues.push({
      id: 'bg-missing',
      severity: 'warn',
      code: 'NO_LAYER0_VIDEO',
      title: 'Transparent overlay without Layer 0 MP4',
      detail: 'Transparent WebView mode is enabled without a Layer 0 background video. Background will encode as solid black.',
      actionHint: 'Attach a background .mp4 in Media Bay or turn off Transparent Overlay.'
    });
  }

  // 6. External URL & Offline CDN Audit
  const { externalUrls } = analyzeLibrariesAndUrls(sourceCode);
  const unmappedUrls = externalUrls.filter((u) => !isOfflineInterceptedUrl(u));
  if (unmappedUrls.length > 0) {
    issues.push({
      id: 'unmapped-cdn',
      severity: 'warn',
      code: 'EXTERNAL_URL',
      title: 'Unmapped external URL detected',
      detail: `${unmappedUrls.length} URL(s) (${unmappedUrls[0]}) are not in the offline vendor bundle and require network access.`,
      actionHint: 'Replace external assets with local media aliases for 100% airplane-mode reliability.'
    });
  } else if (externalUrls.length > 0) {
    issues.push({
      id: 'cdn-intercepted',
      severity: 'pass',
      code: 'OFFLINE_CDN_OK',
      title: 'External CDNs mapped to offline bundle',
      detail: `${externalUrls.length} CDN reference(s) will be served locally from assets/vendor/.`
    });
  }

  // 7. Storage Audit (3x estimated file size)
  if (caps.isNative && caps.freeStorageBytes > 0) {
    const requiredBytes = estimatedBytes * 3;
    if (caps.freeStorageBytes < requiredBytes) {
      issues.push({
        id: 'low-storage',
        severity: 'block',
        code: 'INSUFFICIENT_STORAGE',
        title: 'Insufficient free storage',
        detail: `Need ${formatBytes(requiredBytes)} (3x safety margin) for chunked segments; ${formatBytes(caps.freeStorageBytes)} free.`,
        actionHint: 'Free device storage or lower bitrate/preset.'
      });
    } else {
      issues.push({
        id: 'storage-ok',
        severity: 'pass',
        code: 'STORAGE_OK',
        title: 'Storage headroom verified',
        detail: `${formatBytes(caps.freeStorageBytes)} available (requires ${formatBytes(requiredBytes)}).`
      });
    }
  }

  const canRender = !issues.some((i) => i.severity === 'block');
  return {
    canRender,
    alignedWidth,
    alignedHeight,
    totalFrames,
    estimatedBytes,
    issues
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
