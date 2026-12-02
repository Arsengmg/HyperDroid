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
  let manifestAspect: HyperProject['aspectRatio'] = '9:16';

  const mediaAliases: MediaAlias[] = [];
  let hasBgm = false;

  for (const fullPath of validPaths) {
    const cleanRel = stripPrefix && fullPath.startsWith(stripPrefix)
      ? fullPath.slice(stripPrefix.length)
      : fullPath;
    const baseName = cleanRel.split('/').pop() || cleanRel;
    const lowerRel = cleanRel.toLowerCase();
    const entry = zip.file(fullPath);
    if (!entry) continue;

    if (lowerRel === 'index.html' || (indexHtml === '' && lowerRel.endsWith('.html'))) {
      indexHtml = await entry.async('string');
      assertBudget(indexHtml.length);
      continue;
    }
    if (lowerRel === 'style.css' || lowerRel === 'styles.css' || (styleCss === '' && lowerRel.endsWith('.css'))) {
      styleCss = await entry.async('string');
      assertBudget(styleCss.length);
      continue;
    }
    if (lowerRel === 'script.js' || lowerRel === 'main.js' || (scriptJs === '' && lowerRel.endsWith('.js'))) {
      scriptJs = await entry.async('string');
      assertBudget(scriptJs.length);
      continue;
    }
    if (lowerRel === 'variables.json') {
      variablesJson = await entry.async('string');
      assertBudget(variablesJson.length);
      continue;
    }
    if (lowerRel === 'hyperdroid.json' || lowerRel === 'project.json') {
      try {
        const metaRaw = await entry.async('string');
        assertBudget(metaRaw.length);
        const meta = JSON.parse(metaRaw);
        if (typeof meta.name === 'string' && meta.name.trim()) manifestName = meta.name.trim().slice(0, 120);
        if (typeof meta.fps === 'number' && Number.isFinite(meta.fps) && meta.fps > 0) {
          manifestFps = Math.max(1, Math.min(60, Math.round(meta.fps)));
        }
        if (typeof meta.durationSec === 'number' && Number.isFinite(meta.durationSec) && meta.durationSec >= 0.5) {
          manifestDuration = meta.durationSec;
        }
        if (meta.aspectRatio === '9:16' || meta.aspectRatio === '16:9' || meta.aspectRatio === '21:9' || meta.aspectRatio === '1:1') {
          manifestAspect = meta.aspectRatio;
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('180 MB')) throw err;
        console.warn('[HyperDroid ZIP] Optional manifest JSON invalid, ignoring metadata override:', err);
      }
      continue;
    }

    const mediaInfo = classifyMediaKind(baseName);
    if (mediaInfo) {
      const blob = await entry.async('blob');
      assertBudget(blob.size);
      const typedBlob = new Blob([blob], { type: mediaInfo.mimeType });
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
        sizeBytes: blob.size,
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
    durationSec: estDuration ?? manifestDuration,
    seed: 133742,
    transparentOverlay: mediaAliases.some((m) => m.kind === 'video-bg'),
    colorGrade: { ...NEUTRAL_COLOR_GRADE },
    motionBlur: { ...DEFAULT_MOTION_BLUR },
    mediaAliases,
    beatMarkers: [],
    detectedLibraries,
    sourceOrigin: 'zip-import'
  };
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
        seed: project.seed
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
