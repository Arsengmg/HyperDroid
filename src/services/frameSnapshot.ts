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

function loadImageFromSvgMarkup(svgMarkup: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (ev) => {
      URL.revokeObjectURL(url);
      reject(new Error(`Gagal merender DOM preview ke gambar SVG (${String(ev)})`));
    };
    img.src = url;
  });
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

function drawLiveCanvases(
  ctx: CanvasRenderingContext2D,
  iframeDoc: Document,
  viewW: number,
  viewH: number,
  outW: number,
  outH: number
): number {
  let drawn = 0;
  const liveCanvases = Array.from(iframeDoc.querySelectorAll('canvas'));
  for (const c of liveCanvases) {
    if (c.width <= 0 || c.height <= 0) continue;
    const r = c.getBoundingClientRect();
    const sx = (r.left / viewW) * outW;
    const sy = (r.top / viewH) * outH;
    const sw = ((r.width || viewW) / viewW) * outW;
    const sh = ((r.height || viewH) / viewH) * outH;
    if (sw <= 0 || sh <= 0) continue;
    ctx.drawImage(c, sx, sy, sw, sh);
    drawn++;
  }
  return drawn;
}

function inlineSafeCanvasBackdrops(clonedDoc: Document, origDoc: Document): void {
  const origCanvases = Array.from(origDoc.querySelectorAll('canvas'));
  const clonedCanvases = Array.from(clonedDoc.querySelectorAll('canvas'));
  for (let i = 0; i < origCanvases.length && i < clonedCanvases.length; i++) {
    try {
      const dataUrl = origCanvases[i].toDataURL('image/png');
      const img = clonedDoc.createElement('img');
      img.src = dataUrl;
      img.setAttribute('style', clonedCanvases[i].getAttribute('style') || '');
      img.style.width = `${origCanvases[i].clientWidth || origCanvases[i].width}px`;
      img.style.height = `${origCanvases[i].clientHeight || origCanvases[i].height}px`;
      clonedCanvases[i].replaceWith(img);
    } catch (err) {
      console.warn('[HyperDroid PNG] Tidak dapat menyalin canvas internal:', err);
    }
  }
}

function resolveDocumentBackground(iframeDoc: Document, iframeWin: Window): string | null {
  try {
    const bodyBg = iframeDoc.body ? iframeWin.getComputedStyle(iframeDoc.body).backgroundColor : '';
    const htmlBg = iframeWin.getComputedStyle(iframeDoc.documentElement).backgroundColor;
    for (const bg of [bodyBg, htmlBg]) {
      if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') {
        return bg;
      }
    }
  } catch (err) {
    console.warn('[HyperDroid PNG] Gagal membaca warna latar dokumen:', err);
  }
  return null;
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
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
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
        if (ev.source !== iframe.contentWindow) return;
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
        // Allow scripts a short breath for HYPER_READY, else seek directly on onload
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
  let canAccessLiveIframe = false;
  if (iframe) {
    try {
      canAccessLiveIframe = Boolean(iframe.contentDocument && iframe.contentWindow);
    } catch (err) {
      console.warn('[HyperDroid PNG] Iframe preview terisolasi sandbox, memakai offscreen frame:', err);
      canAccessLiveIframe = false;
    }
  }

  if (!iframe || !canAccessLiveIframe) {
    const tmp = await renderInTemporaryIframe(project, currentTimeSec, width, height);
    iframe = tmp.iframe;
    tempCleanup = tmp.cleanup;
  }

  try {
    if (!iframe.contentDocument || !iframe.contentWindow) {
      throw new Error('Dokumen preview tidak tersedia untuk snapshot PNG.');
    }

    const iframeDoc = iframe.contentDocument;
    const iframeWin = iframe.contentWindow;
    const docBg = resolveDocumentBackground(iframeDoc, iframeWin);
    const bgVideo = document.querySelector<HTMLVideoElement>('video.canvas-bg-video');
    const viewW = Math.max(1, iframeWin.innerWidth || iframe.clientWidth || width);
    const viewH = Math.max(1, iframeWin.innerHeight || iframe.clientHeight || height);

    const prepareBaseCanvas = () => {
      const target = document.createElement('canvas');
      target.width = width;
      target.height = height;
      const targetCtx = target.getContext('2d');
      if (!targetCtx) {
        throw new Error('Gagal membuat konteks Canvas 2D untuk snapshot PNG.');
      }
      targetCtx.fillStyle = docBg || '#07080B';
      targetCtx.fillRect(0, 0, width, height);
      if (bgVideo && project.transparentOverlay && bgVideo.readyState >= 2) {
        try {
          drawCoverVideo(targetCtx, bgVideo, width, height);
        } catch (err) {
          console.warn('[HyperDroid PNG] Gagal menggambar video latar ke snapshot:', err);
        }
      }
      return { target, targetCtx };
    };

    const clonedRoot = iframeDoc.documentElement.cloneNode(true) as HTMLElement;
    clonedRoot.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    const tempDoc = document.implementation.createHTMLDocument('');
    tempDoc.replaceChild(tempDoc.importNode(clonedRoot, true), tempDoc.documentElement);
    inlineSafeCanvasBackdrops(tempDoc, iframeDoc);

    for (const sc of Array.from(tempDoc.querySelectorAll('script'))) {
      sc.remove();
    }

    const serializedHtml = new XMLSerializer().serializeToString(tempDoc.documentElement);
    const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${viewW} ${viewH}">
    <foreignObject width="100%" height="100%">${serializedHtml}</foreignObject>
  </svg>`;

    let blob: Blob;
    try {
      const { target, targetCtx } = prepareBaseCanvas();
      const domImg = await loadImageFromSvgMarkup(svgMarkup);
      targetCtx.drawImage(domImg, 0, 0, width, height);
      blob = await canvasToPngBlob(target);
    } catch (svgOrTaintErr) {
      console.warn('[HyperDroid PNG] Fallback compositing elemen canvas langsung:', svgOrTaintErr);
      const { target: fallbackCanvas, targetCtx: fallbackCtx } = prepareBaseCanvas();
      const drawn = drawLiveCanvases(fallbackCtx, iframeDoc, viewW, viewH, width, height);
      if (drawn === 0) {
        const msg = svgOrTaintErr instanceof Error ? svgOrTaintErr.message : String(svgOrTaintErr);
        throw new Error(`Gagal mengekspor frame preview sebagai PNG: ${msg}`);
      }
      blob = await canvasToPngBlob(fallbackCanvas);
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
