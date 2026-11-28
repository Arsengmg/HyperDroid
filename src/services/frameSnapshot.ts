import { buildExecutableHtml } from '../engine/aiCodeNormalizer';
import { HYPER_SANDBOX_SCRIPT } from '../engine/hyperSandbox';
import { isAndroidNative, saveNativeImagePng } from '../engine/nativeBridge';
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
  switch (aspectRatio) {
    case '9:16':
      return { width: 1080, height: 1920 };
    case '16:9':
      return { width: 1920, height: 1080 };
    case '21:9':
      return { width: 1920, height: 816 };
    case '1:1':
      return { width: 1080, height: 1080 };
  }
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

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.length > 0) {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal mengonversi Blob PNG ke Base64.'));
      }
    };
    reader.onerror = () => {
      reject(new Error(`Gagal membaca Blob PNG: ${reader.error?.message || 'FileReader error'}`));
    };
    reader.readAsDataURL(blob);
  });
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
  if (typeof document === 'undefined') {
    throw new Error('Snapshot PNG hanya tersedia pada lingkungan browser/WebView aktif.');
  }

  const { width, height } = getSnapshotDimensions(project.aspectRatio);
  let tempCleanup: (() => void) | null = null;
  let iframe = document.querySelector<HTMLIFrameElement>('iframe.canvas-iframe');

  if (!iframe || !iframe.contentDocument || !iframe.contentWindow) {
    const tmp = await renderInTemporaryIframe(project, currentTimeSec, width, height);
    iframe = tmp.iframe;
    tempCleanup = tmp.cleanup;
  }

  try {
    if (!iframe.contentDocument || !iframe.contentWindow) {
      throw new Error('Dokumen preview tidak tersedia untuk snapshot PNG.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Gagal membuat konteks Canvas 2D untuk snapshot PNG.');
    }

    const iframeDoc = iframe.contentDocument;
    const iframeWin = iframe.contentWindow;
    const docBg = resolveDocumentBackground(iframeDoc, iframeWin);

    ctx.fillStyle = docBg || '#07080B';
    ctx.fillRect(0, 0, width, height);

    const bgVideo = document.querySelector<HTMLVideoElement>('video.canvas-bg-video');
    if (bgVideo && project.transparentOverlay && bgVideo.readyState >= 2) {
      try {
        drawCoverVideo(ctx, bgVideo, width, height);
      } catch (err) {
        console.warn('[HyperDroid PNG] Gagal menggambar video latar ke snapshot:', err);
      }
    }

    const viewW = Math.max(1, iframeWin.innerWidth || iframe.clientWidth || width);
    const viewH = Math.max(1, iframeWin.innerHeight || iframe.clientHeight || height);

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

    try {
      const domImg = await loadImageFromSvgMarkup(svgMarkup);
      ctx.drawImage(domImg, 0, 0, width, height);
    } catch (svgErr) {
      console.warn('[HyperDroid PNG] Fallback compositing elemen canvas langsung:', svgErr);
      const liveCanvases = Array.from(iframeDoc.querySelectorAll('canvas'));
      if (liveCanvases.length === 0) {
        throw new Error(
          `Gagal menangkap frame preview sebagai PNG: ${svgErr instanceof Error ? svgErr.message : String(svgErr)}`
        );
      }
      for (const c of liveCanvases) {
        const r = c.getBoundingClientRect();
        const sx = (r.left / viewW) * width;
        const sy = (r.top / viewH) * height;
        const sw = ((r.width || viewW) / viewW) * width;
        const sh = ((r.height || viewH) / viewH) * height;
        ctx.drawImage(c, sx, sy, sw, sh);
      }
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b && b.size > 0) resolve(b);
          else reject(new Error('Canvas menghasilkan file PNG kosong (tainted atau belum siap).'));
        },
        'image/png',
        1.0
      );
    });

    const cleanBase = project.name.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'HyperDroid';
    const timeTag = currentTimeSec.toFixed(2).replace('.', '_');
    const fileName = `${cleanBase}_${timeTag}s.png`;

    if (isAndroidNative()) {
      const dataUrl = await blobToDataUrl(blob);
      const nativeRes = await saveNativeImagePng(dataUrl, fileName);
      if (!nativeRes || !nativeRes.saved) {
        throw new Error('Bridge Android gagal menyimpan gambar PNG ke MediaStore.');
      }
      return {
        fileName,
        width,
        height,
        shared: false,
        savedPath: nativeRes.displayPath,
        contentUri: nativeRes.contentUri
      };
    }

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
