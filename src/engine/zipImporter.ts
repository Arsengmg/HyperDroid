import JSZip from 'jszip';
import {
  DEFAULT_MOTION_BLUR,
  NEUTRAL_COLOR_GRADE,
  type HyperProject,
  type MediaAlias,
  type MediaKind
} from '../types/project';
import { analyzeLibrariesAndUrls, estimateDurationSec } from './aiCodeNormalizer';

const MAX_ZIP_BYTES = 120 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 200;
const MAX_UNCOMPRESSED_BYTES = 180 * 1024 * 1024;

export function isUnsafeZipPath(entryPath: string): boolean {
  if (!entryPath || /[\u0000-\u001f]/.test(entryPath)) return true;
  let decoded = entryPath;
  try {
    decoded = decodeURIComponent(entryPath);
  } catch {
    // Keep original if percent-encoding is malformed
  }
  for (const candidate of [entryPath, decoded]) {
    const normalized = candidate.replace(/\\/g, '/');
    if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return true;
    const parts = normalized.split('/');
    if (parts.some((p) => p === '..')) return true;
  }
  return false;
}

function classifyMediaKind(fileName: string): { kind: MediaKind; mimeType: string } | null {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  switch (ext) {
    case 'mp3':
      return { kind: 'audio-bgm', mimeType: 'audio/mpeg' };
    case 'wav':
      return { kind: 'audio-sfx', mimeType: 'audio/wav' };
    case 'm4a':
      return { kind: 'audio-bgm', mimeType: 'audio/mp4' };
    case 'aac':
      return { kind: 'audio-bgm', mimeType: 'audio/aac' };
    case 'ogg':
      return { kind: 'audio-bgm', mimeType: 'audio/ogg' };
    case 'flac':
      return { kind: 'audio-bgm', mimeType: 'audio/flac' };
    case 'mp4':
    case 'mov':
    case 'webm':
      return { kind: 'video-bg', mimeType: `video/${ext === 'mov' ? 'mp4' : ext}` };
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'webp':
    case 'gif':
    case 'svg':
      return {
        kind: 'image',
        mimeType: ext === 'svg' ? 'image/svg+xml' : `image/${ext === 'jpg' ? 'jpeg' : ext}`
      };
    case 'ttf':
    case 'otf':
    case 'woff':
    case 'woff2':
      return { kind: 'font', mimeType: `font/${ext}` };
    default:
      return null;
  }
}

export async function importProjectZip(file: File): Promise<HyperProject> {
  if (file.size > MAX_ZIP_BYTES) {
    throw new Error(`ZIP archive exceeds 120 MB safety cap (${Math.round(file.size / (1024 * 1024))} MB).`);
  }

  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);

  const validPaths: string[] = [];
  zip.forEach((relPath, entry) => {
    if (entry.dir) return;
    if (isUnsafeZipPath(relPath)) {
      throw new Error(`Rejected unsafe ZIP path traversal entry: ${relPath}`);
    }
    if (relPath.startsWith('__MACOSX/') || relPath.endsWith('.DS_Store')) return;
    validPaths.push(relPath);
  });

  if (validPaths.length === 0) {
    throw new Error('ZIP archive contains no usable project files.');
  }
  if (validPaths.length > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive exceeds safety limit of ${MAX_ZIP_ENTRIES} files.`);
  }

  let extractedBytesTotal = 0;
  function assertBudget(byteLen: number) {
    extractedBytesTotal += byteLen;
    if (extractedBytesTotal > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('ZIP uncompressed content exceeds 180 MB safety limit.');
    }
  }

  async function readEntryBoundedBytes(entry: JSZip.JSZipObject): Promise<Uint8Array<ArrayBuffer>> {
    const meta = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
    if (meta && typeof meta.uncompressedSize === 'number' && meta.uncompressedSize >= 0) {
      if (extractedBytesTotal + meta.uncompressedSize > MAX_UNCOMPRESSED_BYTES) {
        throw new Error('ZIP uncompressed content exceeds 180 MB safety limit.');
      }
    }
    const chunks: Uint8Array[] = [];
    let entryBytes = 0;
    await new Promise<void>((resolve, reject) => {
      type StreamHelper = {
        on: (ev: string, fn: (arg: unknown) => void) => void;
        pause: () => void;
        resume: () => void;
      };
      const streamable = entry as JSZip.JSZipObject & {
        internalStream: (type: 'uint8array') => StreamHelper;
      };
      const stream = streamable.internalStream('uint8array');
      stream.on('data', (rawChunk: unknown) => {
        const chunk = rawChunk as Uint8Array;
        entryBytes += chunk.byteLength;
        if (extractedBytesTotal + entryBytes > MAX_UNCOMPRESSED_BYTES) {
          stream.pause();
          reject(new Error('ZIP uncompressed content exceeds 180 MB safety limit.'));
          return;
        }
        chunks.push(chunk);
      });
      stream.on('error', (err: unknown) => reject(err));
      stream.on('end', () => resolve());
      stream.resume();
    });
    assertBudget(entryBytes);
    const out = new Uint8Array(new ArrayBuffer(entryBytes));
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }

  async function readEntryBoundedText(entry: JSZip.JSZipObject): Promise<string> {
    const bytes = await readEntryBoundedBytes(entry);
    return new TextDecoder('utf-8').decode(bytes);
  }

  const firstSegments = new Set(validPaths.map((p) => p.split('/')[0]));
  const hasSingleRoot = firstSegments.size === 1 && validPaths.every((p) => p.includes('/'));
  const stripPrefix = hasSingleRoot ? `${Array.from(firstSegments)[0]}/` : '';

  let indexHtml = '';
  let styleCss = '';
  let scriptJs = '';
  let variablesJson = '{}';
  let manifestName = file.name.replace(/\.(hfproj\.)?zip$/i, '');
  let manifestFps = 30;
  let manifestDuration = 10;
  let hasManifestDuration = false;
  let manifestAspect: HyperProject['aspectRatio'] = '9:16';
  let manifestTransparent: boolean | undefined;
  let manifestColorGrade = { ...NEUTRAL_COLOR_GRADE };
  let manifestMotionBlur = { ...DEFAULT_MOTION_BLUR };
  let manifestSeed = 133742;
  let manifestBeatMarkers: HyperProject['beatMarkers'] = [];

  const mediaAliases: MediaAlias[] = [];
  let hasBgm = false;

  try {
    for (const fullPath of validPaths) {
      const cleanRel = stripPrefix && fullPath.startsWith(stripPrefix)
        ? fullPath.slice(stripPrefix.length)
        : fullPath;
      const baseName = cleanRel.split('/').pop() || cleanRel;
      const lowerRel = cleanRel.toLowerCase();
      const entry = zip.file(fullPath);
      if (!entry) continue;

      if (lowerRel === 'index.html' || (indexHtml === '' && lowerRel.endsWith('.html'))) {
        indexHtml = await readEntryBoundedText(entry);
        continue;
      }
      if (lowerRel === 'style.css' || lowerRel === 'styles.css' || (styleCss === '' && lowerRel.endsWith('.css') && !lowerRel.startsWith('vendor/'))) {
        styleCss = await readEntryBoundedText(entry);
        continue;
      }
      if (lowerRel === 'script.js' || lowerRel === 'main.js' || (scriptJs === '' && lowerRel.endsWith('.js') && !lowerRel.startsWith('vendor/'))) {
        scriptJs = await readEntryBoundedText(entry);
        continue;
      }
      if (lowerRel === 'variables.json') {
        variablesJson = await readEntryBoundedText(entry);
        continue;
      }
      if (lowerRel === 'hyperdroid.json' || lowerRel === 'project.json') {
        try {
          const metaRaw = await readEntryBoundedText(entry);
          const meta = JSON.parse(metaRaw);
          if (typeof meta.name === 'string' && meta.name.trim()) manifestName = meta.name.trim().slice(0, 120);
          if (typeof meta.fps === 'number' && Number.isFinite(meta.fps) && meta.fps > 0) {
            manifestFps = Math.max(1, Math.min(60, Math.round(meta.fps)));
          }
          if (typeof meta.durationSec === 'number' && Number.isFinite(meta.durationSec) && meta.durationSec >= 0.5) {
            manifestDuration = meta.durationSec;
            hasManifestDuration = true;
          }
          if (meta.aspectRatio === '9:16' || meta.aspectRatio === '16:9' || meta.aspectRatio === '21:9' || meta.aspectRatio === '1:1') {
            manifestAspect = meta.aspectRatio;
          }
          if (typeof meta.transparentOverlay === 'boolean') {
            manifestTransparent = meta.transparentOverlay;
          }
          if (meta.colorGrade && typeof meta.colorGrade === 'object') {
            manifestColorGrade = { ...NEUTRAL_COLOR_GRADE, ...meta.colorGrade };
          }
          if (meta.motionBlur && typeof meta.motionBlur === 'object') {
            manifestMotionBlur = { ...DEFAULT_MOTION_BLUR, ...meta.motionBlur };
          }
          if (typeof meta.seed === 'number' && Number.isFinite(meta.seed)) {
            manifestSeed = Math.trunc(meta.seed);
          }
          if (Array.isArray(meta.beatMarkers)) {
            manifestBeatMarkers = meta.beatMarkers.filter(
              (bm: unknown): bm is HyperProject['beatMarkers'][number] =>
                Boolean(bm && typeof bm === 'object' && typeof (bm as { timeSec?: unknown }).timeSec === 'number')
            );
          }
        } catch (err) {
          if (err instanceof Error && err.message.includes('180 MB')) throw err;
          console.warn('[HyperDroid ZIP] Optional manifest JSON invalid, ignoring metadata override:', err);
        }
        continue;
      }

      const mediaInfo = classifyMediaKind(baseName);
      if (mediaInfo) {
        const bytes = await readEntryBoundedBytes(entry);
        const typedBlob = new Blob([bytes], { type: mediaInfo.mimeType });
        const blobUrl = URL.createObjectURL(typedBlob);
        let kind = mediaInfo.kind;
        if (kind === 'audio-bgm') {
          if (hasBgm) kind = 'audio-sfx';
          else hasBgm = true;
        }
        mediaAliases.push({
          id: `media-${crypto.randomUUID().slice(0, 8)}`,
          alias: `./${cleanRel}`,
          fileName: baseName,
          kind,
          mimeType: mediaInfo.mimeType,
          sizeBytes: bytes.byteLength,
          uri: blobUrl,
          volume: 1.0,
          startTimeSec: 0
        });
      }
    }

    if (!indexHtml && !scriptJs) {
      throw new Error('ZIP archive must contain an index.html or script.js file.');
    }

    const allSource = `${indexHtml}\n${styleCss}\n${scriptJs}`;
    const { detectedLibraries } = analyzeLibrariesAndUrls(allSource);
    const estDuration = estimateDurationSec(allSource);
    const isSingle = Boolean(indexHtml) && !styleCss && !scriptJs;

    return {
      id: `proj-${crypto.randomUUID().slice(0, 8)}`,
      name: manifestName || 'Imported ZIP Project',
      updatedAt: Date.now(),
      codeMode: isSingle ? 'single-html' : 'split-tabs',
      singleHtml: isSingle ? indexHtml : '',
      indexHtml: isSingle ? '' : indexHtml || '<div id="app"></div>',
      styleCss: isSingle ? '' : styleCss,
      scriptJs: isSingle ? '' : scriptJs,
      variablesJson,
      aspectRatio: manifestAspect,
      fps: manifestFps,
      durationSec: hasManifestDuration ? manifestDuration : (estDuration ?? manifestDuration),
      seed: manifestSeed,
      transparentOverlay: manifestTransparent ?? mediaAliases.some((m) => m.kind === 'video-bg'),
      colorGrade: manifestColorGrade,
      motionBlur: manifestMotionBlur,
      mediaAliases,
      beatMarkers: manifestBeatMarkers,
      detectedLibraries,
      sourceOrigin: 'zip-import'
    };
  } catch (err) {
    for (const m of mediaAliases) {
      if (m.uri.startsWith('blob:')) {
        URL.revokeObjectURL(m.uri);
      }
    }
    throw err;
  }
}

export async function exportProjectAsZip(project: HyperProject): Promise<Blob> {
  const zip = new JSZip();
  zip.file(
    'hyperdroid.json',
    JSON.stringify(
      {
        name: project.name,
        aspectRatio: project.aspectRatio,
        fps: project.fps,
        durationSec: project.durationSec,
        transparentOverlay: project.transparentOverlay,
        colorGrade: project.colorGrade,
        motionBlur: project.motionBlur,
        seed: project.seed,
        beatMarkers: project.beatMarkers
      },
      null,
      2
    )
  );
  if (project.codeMode === 'single-html') {
    zip.file('index.html', project.singleHtml);
  } else {
    zip.file('index.html', project.indexHtml);
    zip.file('style.css', project.styleCss);
    zip.file('script.js', project.scriptJs);
  }
  zip.file('variables.json', project.variablesJson || '{}');
  return zip.generateAsync({ type: 'blob' });
}
