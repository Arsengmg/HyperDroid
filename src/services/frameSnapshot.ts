import { buildExecutableHtml } from '../engine/aiCodeNormalizer';
import { HYPER_SANDBOX_SCRIPT } from '../engine/hyperSandbox';
import {
  captureNativeFramePng,
  isAndroidNative,
  type NativeFrameCapturePayload
} from '../engine/nativeBridge';
import { getPresetDimensions } from '../engine/preflightAudit';
import type { AspectRatioId, HyperProject } from '../types/project';

export interface SnapshotResult {
  fileName: string;
  width: number;
  height: number;
  shared: boolean;
  savedPath: string;
  contentUri?: string;
}

export function getSnapshotDimensions(aspectRatio: AspectRatioId): { width: number; height: number } {
  return getPresetDimensions(aspectRatio, '1080p');
}

function buildSnapshotFileName(projectName: string, currentTimeSec: number): string {
  const cleanBase = projectName.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'HyperDroid';
  const safeSec = Number.isFinite(currentTimeSec) ? Math.max(0, currentTimeSec) : 0;
  const timeTag = safeSec.toFixed(2).replace('.', '_');
  return `${cleanBase}_${timeTag}s.png`;
}

export function buildNativeFrameCapturePayload(
  project: HyperProject,
  currentTimeSec: number
): NativeFrameCapturePayload {
  const { width, height } = getSnapshotDimensions(project.aspectRatio);
  const safeDuration = Number.isFinite(project.durationSec) && project.durationSec >= 0.5 ? project.durationSec : 10;
  const safeTimeSec = Number.isFinite(currentTimeSec)
    ? Math.max(0, Math.min(safeDuration, currentTimeSec))
    : 0;
  const htmlContent = buildExecutableHtml(project, HYPER_SANDBOX_SCRIPT, {
    forNativeRender: true,
    vendorOriginPrefix: 'https://appassets.androidplatform.net/vendor/'
  });

  return {
    htmlContent,
    currentTimeSec: safeTimeSec,
    width,
    height,
    aspectRatio: project.aspectRatio,
    fps: Math.max(1, Math.min(60, Math.round(project.fps || 30))),
    durationSec: safeDuration,
    transparentOverlay: Boolean(project.transparentOverlay),
    colorGrade: project.colorGrade,
    fileName: buildSnapshotFileName(project.name, safeTimeSec),
    mediaAliases: project.mediaAliases.map((m) => ({
      alias: m.alias,
      uri: m.uri,
      kind: m.kind
    }))
  };
}

function drawCoverVideo(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, outW: number, outH: number): void {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  const srcRatio = vw / vh;
  const dstRatio = outW / outH;
  let drawW = outW;
  let drawH = outH;
  let dx = 0;
  let dy = 0;
  if (srcRatio > dstRatio) {
    drawW = outH * srcRatio;
    dx = (outW - drawW) / 2;
  } else {
    drawH = outW / srcRatio;
    dy = (outH - drawH) / 2;
  }
  ctx.drawImage(video, dx, dy, drawW, drawH);
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  if (canvas.width <= 0 || canvas.height <= 0) {
    return Promise.reject(new Error(`Ukuran kanvas snapshot tidak valid (${canvas.width}x${canvas.height}).`));
  }
  return new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob(
        (b) => {
          if (b && b.size > 0) resolve(b);
          else reject(new Error('Canvas menghasilkan file PNG kosong (tainted atau belum siap).'));
        },
        'image/png',
        1.0
      );
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function waitTwoRafsOrDelay(win: Window): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const fallbackTimer = window.setTimeout(finish, 140);
    try {
      win.requestAnimationFrame(() => {
        win.requestAnimationFrame(() => {
          window.clearTimeout(fallbackTimer);
          finish();
        });
      });
    } catch (err) {
      console.warn('[HyperDroid PNG] requestAnimationFrame iframe tidak tersedia, memakai delay fallback:', err);
    }
  });
}

async function renderInTemporaryIframe(
  project: HyperProject,
  currentTimeSec: number,
  width: number,
  height: number
): Promise<{ iframe: HTMLIFrameElement; cleanup: () => void }> {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const srcDoc = buildExecutableHtml(project, HYPER_SANDBOX_SCRIPT, {
    forNativeRender: false,
    vendorOriginPrefix: `${origin}/vendor/`
  });

  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.style.cssText = `position:fixed;left:-99999px;top:0;width:${width}px;height:${height}px;border:0;visibility:hidden;pointer-events:none;`;
  iframe.srcdoc = srcDoc;

  const cleanup = () => {
    try {
      iframe.remove();
    } catch (err) {
      console.warn('[HyperDroid PNG] Gagal membersihkan iframe snapshot:', err);
    }
  };

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let readyHandled = false;

      const onReadyMessage = (ev: MessageEvent) => {
        if (!iframe.contentWindow || ev.source !== iframe.contentWindow) return;
        const data = ev.data;
        if (!data || typeof data !== 'object' || data.type !== 'HYPER_READY') return;
        triggerSeekAndResolve();
      };

      const cleanupListeners = () => {
        window.removeEventListener('message', onReadyMessage);
      };

      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        reject(new Error('Timeout menyiapkan preview offscreen untuk snapshot PNG.'));
      }, 6000);

      const triggerSeekAndResolve = () => {
        if (readyHandled || settled) return;
        readyHandled = true;
        try {
          const win = iframe.contentWindow;
          if (!win) {
            throw new Error('Window iframe preview tidak tersedia.');
          }
          win.postMessage({ type: 'HYPER_SET_GRADE', grade: project.colorGrade }, '*');
          win.postMessage(
            {
              type: 'HYPER_SEEK',
              timeSec: currentTimeSec,
              fps: project.fps,
              seed: project.seed,
              resetSeed: true
            },
            '*'
          );
          void waitTwoRafsOrDelay(win).then(() => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            cleanupListeners();
            resolve();
          });
        } catch (err) {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          cleanupListeners();
          reject(err);
        }
      };

      window.addEventListener('message', onReadyMessage);
      iframe.onload = () => {
        window.setTimeout(() => {
          triggerSeekAndResolve();
        }, 50);
      };

      document.body.appendChild(iframe);
    });
  } catch (err) {
    cleanup();
    throw err;
  }

  return { iframe, cleanup };
}

function captureOpaqueIframeViaPostMessage(
  iframe: HTMLIFrameElement,
  width: number,
  height: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    const win = iframe.contentWindow;
    if (!win) {
      reject(new Error('Window iframe preview tidak tersedia untuk snapshot PNG.'));
      return;
    }
    const requestId = `cap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;

    const onMessage = (ev: MessageEvent) => {
      if (!iframe.contentWindow || ev.source !== iframe.contentWindow) return;
      const data = ev.data;
      if (!data || typeof data !== 'object' || data.type !== 'HYPER_CAPTURE_RESULT') return;
      if (data.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      if (typeof data.dataUrl === 'string' && data.dataUrl.startsWith('data:image/')) {
        resolve(data.dataUrl);
      } else {
        reject(new Error(typeof data.error === 'string' ? data.error : 'Gagal menangkap frame di sandbox iframe.'));
      }
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      reject(new Error('Timeout menunggu hasil snapshot PNG dari sandbox preview.'));
    }, 6000);

    window.addEventListener('message', onMessage);
    win.postMessage({ type: 'HYPER_CAPTURE_FRAME', requestId, width, height }, '*');
  });
}

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar hasil snapshot sandbox.'));
    img.src = dataUrl;
  });
}

export async function capturePreviewFramePng(
  project: HyperProject,
  currentTimeSec: number
): Promise<SnapshotResult> {
  if (isAndroidNative()) {
    const payload = buildNativeFrameCapturePayload(project, currentTimeSec);
    const nativeRes = await captureNativeFramePng(payload);
    if (!nativeRes || !nativeRes.saved) {
      throw new Error('Bridge Android gagal menangkap & menyimpan frame PNG ke MediaStore.');
    }
    return {
      fileName: nativeRes.fileName || payload.fileName,
      width: nativeRes.width || payload.width,
      height: nativeRes.height || payload.height,
      shared: false,
      savedPath: nativeRes.displayPath,
      contentUri: nativeRes.contentUri
    };
  }

  if (typeof document === 'undefined') {
    throw new Error('Snapshot PNG hanya tersedia pada lingkungan browser/WebView aktif.');
  }

  const { width, height } = getSnapshotDimensions(project.aspectRatio);
  if (width <= 0 || height <= 0) {
    throw new Error(`Dimensi snapshot tidak valid (${width}x${height}).`);
  }
  let tempCleanup: (() => void) | null = null;
  let iframe = document.querySelector<HTMLIFrameElement>('iframe.canvas-iframe');
  if (!iframe || !iframe.contentWindow) {
    const tmp = await renderInTemporaryIframe(project, currentTimeSec, width, height);
    iframe = tmp.iframe;
    tempCleanup = tmp.cleanup;
  }

  try {
    const dataUrl = await captureOpaqueIframeViaPostMessage(iframe, width, height);
    const bgVideo = document.querySelector<HTMLVideoElement>('video.canvas-bg-video');
    let blob: Blob;

    if (bgVideo && project.transparentOverlay && bgVideo.readyState >= 2) {
      const target = document.createElement('canvas');
      target.width = width;
      target.height = height;
      const targetCtx = target.getContext('2d');
      if (!targetCtx) {
        throw new Error('Gagal membuat konteks Canvas 2D untuk snapshot PNG.');
      }
      targetCtx.fillStyle = '#07080B';
      targetCtx.fillRect(0, 0, width, height);
      try {
        drawCoverVideo(targetCtx, bgVideo, width, height);
      } catch (err) {
        console.warn('[HyperDroid PNG] Gagal menggambar video latar ke snapshot:', err);
      }
      const fgImg = await loadImageFromDataUrl(dataUrl);
      targetCtx.drawImage(fgImg, 0, 0, width, height);
      blob = await canvasToPngBlob(target);
    } else {
      const target = document.createElement('canvas');
      target.width = width;
      target.height = height;
      const targetCtx = target.getContext('2d');
      if (!targetCtx) {
        throw new Error('Gagal membuat konteks Canvas 2D untuk snapshot PNG.');
      }
      const fgImg = await loadImageFromDataUrl(dataUrl);
      targetCtx.drawImage(fgImg, 0, 0, width, height);
      blob = await canvasToPngBlob(target);
    }

    const fileName = buildSnapshotFileName(project.name, currentTimeSec);

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
      try {
        const pngFile = new File([blob], fileName, { type: 'image/png' });
        const canShareFiles = typeof navigator.canShare === 'function' ? navigator.canShare({ files: [pngFile] }) : false;
        if (canShareFiles) {
          await navigator.share({
            files: [pngFile],
            title: `${project.name} (${fileName})`
          });
          return { fileName, width, height, shared: true, savedPath: fileName };
        }
      } catch (shareErr) {
        if (shareErr instanceof DOMException && shareErr.name === 'AbortError') {
          throw new Error('Penyimpanan/berbagi PNG dibatalkan.');
        }
        console.warn('[HyperDroid PNG] Web Share file fallback ke unduhan standar:', shareErr);
      }
    }

    const downloadUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = downloadUrl;
    anchor.download = fileName;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 4000);

    return { fileName, width, height, shared: false, savedPath: fileName };
  } finally {
    if (tempCleanup) tempCleanup();
  }
}
