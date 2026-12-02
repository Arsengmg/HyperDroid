import type { HyperProject, TimelineClip, TrackKind } from '../types/project';

export interface ParsedCompositionMeta {
  compositionId: string;
  durationSec: number;
  fps: number;
  clips: TimelineClip[];
}

function readAttr(tagOpen: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tagOpen.match(re);
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? '').trim();
}

function escapeHtmlAttr(val: string): string {
  return val.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function setOrUpdateAttr(tagOpen: string, attrName: string, value: string): string {
  const safeVal = escapeHtmlAttr(value);
  const re = new RegExp(`(\\b${attrName}\\s*=\\s*)(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
  if (re.test(tagOpen)) {
    return tagOpen.replace(re, (_m, prefix: string) => `${prefix}"${safeVal}"`);
  }
  const insertAt = tagOpen.endsWith('/>') ? tagOpen.length - 2 : tagOpen.length - 1;
  return `${tagOpen.slice(0, insertAt)} ${attrName}="${safeVal}"${tagOpen.slice(insertAt)}`;
}

function suffixDuplicateNestedIds(fragment: string, suffix: string): string {
  return fragment.replace(/\bid\s*=\s*(["'])([^"']+)\1/gi, (_m, q: string, idVal: string) => `id=${q}${idVal}-${suffix}${q}`);
}

export function getActiveSourceHtml(project: HyperProject): string {
  return project.codeMode === 'single-html' ? project.singleHtml : project.indexHtml;
}

export function applySourceHtmlToProject(project: HyperProject, nextHtml: string): Partial<HyperProject> {
  return project.codeMode === 'single-html' ? { singleHtml: nextHtml } : { indexHtml: nextHtml };
}

/**
 * Parses HyperFrames composition attributes and `.clip` elements safely without needing live DOM.
 */
export function parseCompositionClips(
  html: string,
  fallbackDurationSec: number,
  fallbackFps: number
): ParsedCompositionMeta {
  let compositionId = 'main';
  let durationSec = fallbackDurationSec;
  let fps = fallbackFps;

  const compMatch = html.match(/<([a-zA-Z0-9_-]+)[^>]*\bdata-composition-id\s*=[^>]*>/i);
  if (compMatch) {
    compositionId = readAttr(compMatch[0], 'data-composition-id') || 'main';
    const dAttr = Number(readAttr(compMatch[0], 'data-duration'));
    if (Number.isFinite(dAttr) && dAttr > 0) durationSec = dAttr;
    const fAttr = Number(readAttr(compMatch[0], 'data-fps'));
    if (Number.isFinite(fAttr) && fAttr > 0) fps = fAttr;
  }

  const clips: TimelineClip[] = [];
  const tagRe = /<([a-zA-Z][a-zA-Z0-9-]*)(\s+[^>]*?)>/g;
  let m: RegExpExecArray | null;
  let seq = 0;

  while ((m = tagRe.exec(html)) !== null) {
    const tagName = m[1].toLowerCase();
    const fullOpen = m[0];
    const classAttr = readAttr(fullOpen, 'class') || '';
    const classes = classAttr.split(/\s+/).filter(Boolean);
    const hasClipClass = classes.includes('clip');
    const hasStart = readAttr(fullOpen, 'data-start') !== null;

    if (!hasClipClass && !hasStart) continue;

    seq++;
    const id = readAttr(fullOpen, 'id') || `clip-${seq}`;
    const label =
      readAttr(fullOpen, 'data-label') ||
      readAttr(fullOpen, 'aria-label') ||
      readAttr(fullOpen, 'id') ||
      `${tagName.toUpperCase()} ${seq}`;
    const startSec = Math.max(0, Number(readAttr(fullOpen, 'data-start') ?? 0) || 0);
    const rawDur = Number(readAttr(fullOpen, 'data-duration'));
    const clipDuration = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : Math.max(0.5, durationSec - startSec);
    const trackIndex = Math.max(0, Number.parseInt(readAttr(fullOpen, 'data-track-index') ?? '0', 10) || 0);
    const rawKind = (readAttr(fullOpen, 'data-track-kind') || '').toLowerCase();
    const trackKind: TrackKind =
      rawKind === 'audio' || rawKind === 'video' || rawKind === 'captions'
        ? rawKind
        : tagName === 'audio'
          ? 'audio'
          : tagName === 'video'
            ? 'video'
            : 'graphics';

    clips.push({
      id,
      label,
      startSec,
      durationSec: clipDuration,
      trackIndex,
      trackKind,
      tagName
    });
  }

  return { compositionId, durationSec, fps, clips };
}

function findElementRangeById(html: string, id: string): { openStart: number; openEnd: number; closeEnd: number } | null {
  const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const openRe = new RegExp(`<([a-zA-Z][a-zA-Z0-9-]*)\\b[^>]*\\bid\\s*=\\s*(?:"${escapedId}"|'${escapedId}')[^>]*>`, 'i');
  const m = openRe.exec(html);
  if (!m) return null;

  const tagName = m[1];
  const openStart = m.index;
  const openEnd = openStart + m[0].length;
  if (m[0].endsWith('/>') || /^(img|input|br|hr|source|meta|link)$/i.test(tagName)) {
    return { openStart, openEnd, closeEnd: openEnd };
  }

  const tagTokenRe = new RegExp(`<(/?)(${tagName})\\b[^>]*>`, 'gi');
  tagTokenRe.lastIndex = openEnd;
  let depth = 1;
  let tok: RegExpExecArray | null;
  while ((tok = tagTokenRe.exec(html)) !== null) {
    if (tok[1] === '/') {
      depth--;
      if (depth === 0) {
        return { openStart, openEnd, closeEnd: tok.index + tok[0].length };
      }
    } else if (!tok[0].endsWith('/>')) {
      depth++;
    }
  }
  return { openStart, openEnd, closeEnd: openEnd };
}

export function patchClipTimingInHtml(
  html: string,
  clipId: string,
  nextStartSec: number,
  nextDurationSec: number,
  nextTrackIndex?: number
): string {
  const range = findElementRangeById(html, clipId);
  if (!range) return html;
  let openTag = html.slice(range.openStart, range.openEnd);
  openTag = setOrUpdateAttr(openTag, 'data-start', nextStartSec.toFixed(2));
  openTag = setOrUpdateAttr(openTag, 'data-duration', Math.max(0.2, nextDurationSec).toFixed(2));
  if (typeof nextTrackIndex === 'number') {
    openTag = setOrUpdateAttr(openTag, 'data-track-index', String(Math.max(0, Math.round(nextTrackIndex))));
  }
  return `${html.slice(0, range.openStart)}${openTag}${html.slice(range.openEnd)}`;
}

export function splitClipInHtml(html: string, clipId: string, splitAtSec: number): string {
  const range = findElementRangeById(html, clipId);
  if (!range) return html;
  const openTag = html.slice(range.openStart, range.openEnd);
  const start = Number(readAttr(openTag, 'data-start') ?? 0) || 0;
  const dur = Number(readAttr(openTag, 'data-duration') ?? 2) || 2;
  if (splitAtSec <= start + 0.1 || splitAtSec >= start + dur - 0.1) return html;

  const firstDur = splitAtSec - start;
  const secondDur = start + dur - splitAtSec;
  const firstOpen = setOrUpdateAttr(openTag, 'data-duration', firstDur.toFixed(2));
  const fullInnerAndClose = html.slice(range.openEnd, range.closeEnd);

  const suffix = `b-${Math.floor(splitAtSec * 100)}`;
  const newId = `${clipId}-${suffix}`;
  let secondOpen = setOrUpdateAttr(openTag, 'id', newId);
  secondOpen = setOrUpdateAttr(secondOpen, 'data-start', splitAtSec.toFixed(2));
  secondOpen = setOrUpdateAttr(secondOpen, 'data-duration', secondDur.toFixed(2));
  const secondInnerAndClose = suffixDuplicateNestedIds(fullInnerAndClose, suffix);

  return `${html.slice(0, range.openStart)}${firstOpen}${fullInnerAndClose}\n  ${secondOpen}${secondInnerAndClose}${html.slice(range.closeEnd)}`;
}

export function duplicateClipInHtml(html: string, clipId: string): string {
  const range = findElementRangeById(html, clipId);
  if (!range) return html;
  const openTag = html.slice(range.openStart, range.openEnd);
  const start = Number(readAttr(openTag, 'data-start') ?? 0) || 0;
  const dur = Number(readAttr(openTag, 'data-duration') ?? 2) || 2;
  const newStart = start + dur;
  const suffix = `copy-${Date.now().toString(36).slice(-4)}`;
  const newId = `${clipId}-${suffix}`;
  let dupOpen = setOrUpdateAttr(openTag, 'id', newId);
  dupOpen = setOrUpdateAttr(dupOpen, 'data-start', newStart.toFixed(2));
  const rest = suffixDuplicateNestedIds(html.slice(range.openEnd, range.closeEnd), suffix);
  return `${html.slice(0, range.closeEnd)}\n  ${dupOpen}${rest}${html.slice(range.closeEnd)}`;
}

export function deleteClipInHtml(html: string, clipId: string): string {
  const range = findElementRangeById(html, clipId);
  if (!range) return html;
  return `${html.slice(0, range.openStart)}${html.slice(range.closeEnd)}`;
}

export function patchElementPropsInHtml(
  html: string,
  elementId: string,
  patch: {
    textContent?: string;
    color?: string;
    backgroundColor?: string;
    opacity?: number;
    tx?: number;
    ty?: number;
    scale?: number;
    rotateDeg?: number;
  }
): string {
  const range = findElementRangeById(html, elementId);
  if (!range) return html;

  let openTag = html.slice(range.openStart, range.openEnd);
  const existingStyle = readAttr(openTag, 'style') || '';
  const styleMap = new Map<string, string>();
  for (const decl of existingStyle.split(';')) {
    const colon = decl.indexOf(':');
    if (colon > 0) {
      const k = decl.slice(0, colon).trim().toLowerCase();
      const v = decl.slice(colon + 1).trim();
      if (k && v) styleMap.set(k, v);
    }
  }

  if (patch.color !== undefined) styleMap.set('color', patch.color);
  if (patch.backgroundColor !== undefined) styleMap.set('background-color', patch.backgroundColor);
  if (patch.opacity !== undefined) styleMap.set('opacity', String(patch.opacity));
  if (patch.tx !== undefined || patch.ty !== undefined) {
    const existingTr = (styleMap.get('translate') || '').trim().split(/\s+/);
    const curTx = parseFloat(existingTr[0] || '0') || 0;
    const curTy = parseFloat(existingTr[1] || '0') || 0;
    const nextTx = patch.tx !== undefined ? Math.round(patch.tx) : curTx;
    const nextTy = patch.ty !== undefined ? Math.round(patch.ty) : curTy;
    styleMap.set('translate', `${nextTx}px ${nextTy}px`);
  }
  if (patch.scale !== undefined) styleMap.set('scale', String(patch.scale));
  if (patch.rotateDeg !== undefined) styleMap.set('rotate', `${Math.round(patch.rotateDeg)}deg`);

  if (styleMap.size > 0) {
    const serialized = Array.from(styleMap.entries())
      .map(([k, v]) => `${k}: ${v}`)
      .join('; ');
    openTag = setOrUpdateAttr(openTag, 'style', serialized);
  }

  let nextHtml = `${html.slice(0, range.openStart)}${openTag}${html.slice(range.openEnd)}`;

  // If element has simple text inner content (no nested tags), patch text safely
  if (patch.textContent !== undefined && range.closeEnd > range.openEnd) {
    const updatedRange = findElementRangeById(nextHtml, elementId);
    if (updatedRange) {
      const innerAndClose = nextHtml.slice(updatedRange.openEnd, updatedRange.closeEnd);
      const closeTagIdx = innerAndClose.lastIndexOf('</');
      if (closeTagIdx >= 0) {
        const inner = innerAndClose.slice(0, closeTagIdx);
        const closeTag = innerAndClose.slice(closeTagIdx);
        if (!/<[a-zA-Z]/.test(inner)) {
          const escaped = patch.textContent
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
          nextHtml = `${nextHtml.slice(0, updatedRange.openEnd)}${escaped}${closeTag}${nextHtml.slice(updatedRange.closeEnd)}`;
        }
      }
    }
  }

  return nextHtml;
}

export function insertClipBlockIntoHtml(html: string, snippet: string): string {
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, () => `  ${snippet}\n</body>`);
  }
  return `${html}\n${snippet}`;
}
