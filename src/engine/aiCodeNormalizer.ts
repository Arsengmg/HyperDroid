import type { AspectRatioId, CodeMode, HyperProject, MediaAlias, ProjectVariableSchema } from '../types/project';

export interface ExtractedAiCode {
  codeMode: CodeMode;
  singleHtml: string;
  indexHtml: string;
  styleCss: string;
  scriptJs: string;
  variablesJson: string;
  detectedLibraries: string[];
  referencedAliases: string[];
  externalUrls: string[];
  suggestedDurationSec: number | null;
  suggestedAspectRatio: AspectRatioId | null;
  summary: string;
}

interface FenceBlock {
  lang: string;
  content: string;
}

const FENCE_RE = /```([a-zA-Z0-9_-]*)[ \t]*\r?\n([\s\S]*?)```/g;

export const OFFLINE_CDN_MAP: Array<{ pattern: RegExp; localPath: string; label: string }> = [
  { pattern: /TextPlugin(?:\.min)?\.m?js(?:[?#]|$)/i, localPath: 'TextPlugin.min.js', label: 'GSAP TextPlugin' },
  { pattern: /MotionPathPlugin(?:\.min)?\.m?js(?:[?#]|$)/i, localPath: 'MotionPathPlugin.min.js', label: 'GSAP MotionPathPlugin' },
  {
    pattern:
      /(?:^|\/)gsap(?:\.(?:min|umd|esm))?\.m?js(?:[?#]|$)|^https?:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net\/npm|esm\.sh|cdn\.skypack\.dev)\/gsap(?:@[^/?#]+)?(?:\/(?:\+esm|(?:dist\/)?gsap(?:\.(?:min|umd|esm))?\.m?js)?)?(?:[?#]|$)/i,
    localPath: 'gsap.min.js',
    label: 'GSAP 3'
  },
  {
    pattern:
      /^(?!.*\/examples\/jsm?\/)(?:(?:.*\/)?three(?:\.(?:module|core|umd|global|browser))?(?:\.min)?\.(?:m?js|cjs)(?:[?#].*)?$|https?:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net\/npm|esm\.sh|cdn\.skypack\.dev)\/three(?:@[^/?#]+)?(?:\/(?:\+esm|build\/three[^/?#]*)?)?(?:[?#].*)?$|https?:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/three\.js\/[^/?#]+\/three(?:\.(?:module|core|umd|global|browser))?(?:\.min)?\.(?:m?js|cjs)(?:[?#].*)?$)/i,
    localPath: 'three.min.js',
    label: 'Three.js'
  },
  { pattern: /anime(?:\.min)?\.m?js(?:[?#]|$)/i, localPath: 'anime.min.js', label: 'Anime.js' },
  { pattern: /lottie(?:\.min)?\.m?js(?:[?#]|$)/i, localPath: 'lottie.min.js', label: 'Lottie-Web' },
  { pattern: /hyper-shaders\.js(?:[?#]|$)/i, localPath: 'hyper-shaders.js', label: 'HyperShaders' },
  { pattern: /fonts\.googleapis\.com/i, localPath: 'offline-fonts.css', label: 'Offline Fonts' }
];

export function extractAiResponseCode(rawInput: string): ExtractedAiCode {
  const trimmed = rawInput.trim();
  const blocks: FenceBlock[] = [];

  let match: RegExpExecArray | null;
  FENCE_RE.lastIndex = 0;
  while ((match = FENCE_RE.exec(trimmed)) !== null) {
    const lang = (match[1] || '').toLowerCase().trim();
    const content = match[2].trim();
    if (content.length > 0) {
      blocks.push({ lang, content });
    }
  }

  const htmlParts: string[] = [];
  const cssParts: string[] = [];
  const jsParts: string[] = [];
  const jsonParts: string[] = [];

  if (blocks.length > 0) {
    for (const block of blocks) {
      if (block.lang === 'html' || block.lang === 'htm' || block.lang === 'svg') {
        htmlParts.push(block.content);
      } else if (block.lang === 'css' || block.lang === 'scss') {
        cssParts.push(block.content);
      } else if (block.lang === 'js' || block.lang === 'javascript' || block.lang === 'ts') {
        jsParts.push(block.content);
      } else if (block.lang === 'json') {
        jsonParts.push(block.content);
      } else {
        if (/<(!doctype|html|head|body|div|canvas|svg|style|script)\b/i.test(block.content)) {
          htmlParts.push(block.content);
        } else if (/(gsap\.|THREE\.|anime\(|requestAnimationFrame|document\.)/.test(block.content)) {
          jsParts.push(block.content);
        } else if (/\{[\s\S]*:[\s\S]*;[\s\S]*\}/.test(block.content) && !/function\s*\(/.test(block.content)) {
          cssParts.push(block.content);
        } else {
          htmlParts.push(block.content);
        }
      }
    }
  } else {
    if (/<(!doctype|html|head|body|div|canvas|svg|style|script)\b/i.test(trimmed)) {
      htmlParts.push(trimmed);
    } else if (/(gsap\.|THREE\.|anime\(|requestAnimationFrame|document\.)/.test(trimmed)) {
      jsParts.push(trimmed);
    } else if (/\{[\s\S]*:[\s\S]*;[\s\S]*\}/.test(trimmed)) {
      cssParts.push(trimmed);
    } else {
      htmlParts.push(`<div class="stage">\n  <h1>${escapeHtml(trimmed.slice(0, 140) || 'HyperDroid Stage')}</h1>\n</div>`);
    }
  }

  const combinedHtml = htmlParts.join('\n\n');
  const combinedCss = cssParts.join('\n\n');
  const combinedJs = jsParts.join('\n\n');
  const variablesJson = jsonParts.find((j) => isValidJsonObject(j)) || '{}';

  const isSingleFullDoc =
    htmlParts.length > 0 &&
    cssParts.length === 0 &&
    jsParts.length === 0;

  const codeMode: CodeMode = isSingleFullDoc ? 'single-html' : 'split-tabs';

  const allSource = [combinedHtml, combinedCss, combinedJs].join('\n');
  const { detectedLibraries, externalUrls } = analyzeLibrariesAndUrls(allSource);
  const referencedAliases = extractLocalAliases(allSource);
  const suggestedDurationSec = estimateDurationSec(allSource);
  const suggestedAspectRatio = detectAspectRatioFromHtml(allSource);

  const singleHtml = isSingleFullDoc
    ? ensureHtmlDocument(combinedHtml)
    : composeSplitToSingleHtml(
        combinedHtml || '<div id="app" class="stage"></div>',
        combinedCss,
        combinedJs
      );

  const summaryParts: string[] = [];
  summaryParts.push(codeMode === 'single-html' ? 'Single-File HTML' : '3-Tab HTML/CSS/JS');
  if (detectedLibraries.length > 0) summaryParts.push(detectedLibraries.join(', '));
  if (referencedAliases.length > 0) summaryParts.push(`${referencedAliases.length} media alias(es)`);

  return {
    codeMode,
    singleHtml,
    indexHtml: combinedHtml || '<div id="app" class="stage"></div>',
    styleCss: combinedCss || 'html, body { margin: 0; width: 100%; height: 100%; background: #1A1918; color: #F4F3F0; }',
    scriptJs: combinedJs,
    variablesJson,
    detectedLibraries,
    referencedAliases,
    externalUrls,
    suggestedDurationSec,
    suggestedAspectRatio,
    summary: summaryParts.join(' | ')
  };
}

export function analyzeLibrariesAndUrls(code: string): {
  detectedLibraries: string[];
  externalUrls: string[];
} {
  const libs = new Set<string>();
  const urls = new Set<string>();

  if (/\bgsap\b/i.test(code)) libs.add('GSAP 3');
  if (/\bTHREE\b|three(?:\.module)?(?:\.min)?\.js/i.test(code)) libs.add('Three.js');
  if (/\banime\s*\(|anime(?:\.min)?\.js/i.test(code)) libs.add('Anime.js');
  if (/\blottie\b/i.test(code)) libs.add('Lottie-Web');
  if (/HyperShaders|hyper-shaders\.js/i.test(code)) libs.add('HyperShaders');
  if (/@keyframes\b|animation\s*:/i.test(code)) libs.add('CSS Animations');
  if (/getContext\(\s*['"]webgl/i.test(code) || /ShaderMaterial/i.test(code)) libs.add('WebGL / GLSL');
  if (/backdrop-filter\s*:/i.test(code)) libs.add('CSS Backdrop Filter');

  const urlRe = /https?:\/\/[^\s"'`)>]+/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(code)) !== null) {
    urls.add(m[0]);
  }

  return {
    detectedLibraries: Array.from(libs),
    externalUrls: Array.from(urls)
  };
}

export function extractLocalAliases(code: string): string[] {
  const found = new Set<string>();
  const aliasRe = /['"`](\.\/[A-Za-z0-9_.\-\/]+\.(?:mp3|wav|m4a|aac|ogg|flac|mp4|webm|mov|png|jpe?g|webp|gif|svg|woff2?|ttf|otf|json))['"`]/gi;
  let m: RegExpExecArray | null;
  while ((m = aliasRe.exec(code)) !== null) {
    found.add(m[1]);
  }
  return Array.from(found);
}

export function estimateDurationSec(code: string): number | null {
  const explicit = code.match(/\b(?:TOTAL_DURATION|totalDuration|DURATION_SEC|durationSec|VIDEO_DURATION)\s*[:=]\s*(\d+(?:\.\d+)?)/i);
  if (explicit) {
    const val = Number(explicit[1]);
    if (Number.isFinite(val) && val >= 0.5) return Math.round(val * 10) / 10;
  }
  const compDur = code.match(/data-composition-id\s*=\s*["'][^"']*["'][^>]*\bdata-duration\s*=\s*["'](\d+(?:\.\d+)?)["']/i) ??
    code.match(/\bdata-duration\s*=\s*["'](\d+(?:\.\d+)?)["'][^>]*data-composition-id/i);
  if (compDur) {
    const dv = Number(compDur[1]);
    if (Number.isFinite(dv) && dv >= 0.5) return Math.round(dv * 10) / 10;
  }
  return null;
}

export function classifyAspectRatio(width: number, height: number): AspectRatioId {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return '9:16';
  }
  const ratio = width / height;
  if (ratio >= 2.0) return '21:9';
  if (ratio >= 1.25) return '16:9';
  if (ratio <= 0.8) return '9:16';
  return '1:1';
}

export function detectAspectRatioFromHtml(code: string): AspectRatioId | null {
  // 1. Explicit <meta name="hyperdroid-aspect" content="...">
  const aspectMetaMatch =
    code.match(/<meta\b[^>]*\bname\s*=\s*["']hyperdroid-aspect["'][^>]*\bcontent\s*=\s*["']([^"']+)["']/i) ??
    code.match(/<meta\b[^>]*\bcontent\s*=\s*["']([^"']+)["'][^>]*\bname\s*=\s*["']hyperdroid-aspect["']/i);
  if (aspectMetaMatch) {
    const val = aspectMetaMatch[1].trim().toLowerCase();
    if (val === '16:9' || val === 'landscape') return '16:9';
    if (val === '9:16' || val === 'portrait') return '9:16';
    if (val === '1:1' || val === 'square') return '1:1';
    if (val === '21:9') return '21:9';
  }

  // 2. Explicit <meta name="hyperdroid-resolution" content="WxH">
  const resMetaMatch =
    code.match(/<meta\b[^>]*\bname\s*=\s*["']hyperdroid-resolution["'][^>]*\bcontent\s*=\s*["'](\d+)\s*[x×]\s*(\d+)["']/i) ??
    code.match(/<meta\b[^>]*\bcontent\s*=\s*["'](\d+)\s*[x×]\s*(\d+)["'][^>]*\bname\s*=\s*["']hyperdroid-resolution["']/i);
  if (resMetaMatch) {
    return classifyAspectRatio(Number(resMetaMatch[1]), Number(resMetaMatch[2]));
  }

  // 3. CSS aspect-ratio: W / H or single float
  const cssAspectMatch = code.match(/\baspect-ratio\s*:\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?/i);
  if (cssAspectMatch) {
    const w = Number(cssAspectMatch[1]);
    const h = cssAspectMatch[2] ? Number(cssAspectMatch[2]) : 1;
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return classifyAspectRatio(w, h);
    }
  }

  // 4. Explicit stage/canvas dimensions >= 240px (prevents small icon false positives)
  const canvasAttrMatch =
    code.match(/<canvas\b[^>]*\bwidth\s*=\s*["']?(\d{3,4})["']?[^>]*\bheight\s*=\s*["']?(\d{3,4})["']?/i) ??
    code.match(/<canvas\b[^>]*\bheight\s*=\s*["']?(\d{3,4})["']?[^>]*\bwidth\s*=\s*["']?(\d{3,4})["']?/i);
  if (canvasAttrMatch) {
    const isWidthFirst = /<canvas\b[^>]*\bwidth/i.test(canvasAttrMatch[0]);
    const w = Number(isWidthFirst ? canvasAttrMatch[1] : canvasAttrMatch[2]);
    const h = Number(isWidthFirst ? canvasAttrMatch[2] : canvasAttrMatch[1]);
    if (w >= 240 && h >= 240) return classifyAspectRatio(w, h);
  }

  const pairPatterns: Array<{ re: RegExp; widthFirst: boolean }> = [
    { re: /\bwidth\s*:\s*(\d{3,4})px[\s\S]{0,120}\bheight\s*:\s*(\d{3,4})px/i, widthFirst: true },
    { re: /\bheight\s*:\s*(\d{3,4})px[\s\S]{0,120}\bwidth\s*:\s*(\d{3,4})px/i, widthFirst: false },
    { re: /\bsetSize\s*\(\s*(\d{3,4})\s*,\s*(\d{3,4})\s*\)/i, widthFirst: true },
    { re: /\bWIDTH\s*[:=]\s*(\d{3,4})[\s\S]{0,80}\bHEIGHT\s*[:=]\s*(\d{3,4})/i, widthFirst: true }
  ];
  for (const { re, widthFirst } of pairPatterns) {
    const m = code.match(re);
    if (m) {
      const w = Number(widthFirst ? m[1] : m[2]);
      const h = Number(widthFirst ? m[2] : m[1]);
      if (w >= 240 && h >= 240) return classifyAspectRatio(w, h);
    }
  }

  return null;
}

function matchOfflineCdnEntry(urlOrSrc: string) {
  const clean = urlOrSrc.trim();
  for (const entry of OFFLINE_CDN_MAP) {
    if (entry.pattern.test(clean)) return entry;
  }
  return undefined;
}

function resolveGlobalForImportSpecifier(spec: string): string | null {
  const clean = spec.trim();
  if (/^three$/i.test(clean) || matchOfflineCdnEntry(clean)?.localPath === 'three.min.js') {
    return 'window.THREE';
  }
  if (/^gsap$/i.test(clean) || matchOfflineCdnEntry(clean)?.localPath === 'gsap.min.js') {
    return 'window.gsap';
  }
  return null;
}

function rewriteInlineEsmImports(html: string): string {
  let out = html.replace(
    /^([ \t]*)import\s+(?:(\*\s+as\s+[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*)(?:\s*,\s*\{([^}]+)\})?|\{([^}]+)\})\s+from\s+(['"])([^'"]+)\5\s*;?/gm,
    (
      full,
      indent: string,
      mainSpec: string | undefined,
      trailingNamed: string | undefined,
      onlyNamed: string | undefined,
      _q: string,
      spec: string
    ) => {
      const targetGlobal = resolveGlobalForImportSpecifier(spec);
      if (!targetGlobal) return full;
      const statements: string[] = [];
      if (mainSpec) {
        const nsMatch = mainSpec.match(/^\*\s+as\s+([A-Za-z_$][\w$]*)$/);
        const ident = nsMatch ? nsMatch[1] : mainSpec.trim();
        statements.push(`${indent}const ${ident} = ${targetGlobal};`);
      }
      const namedRaw = trailingNamed || onlyNamed;
      if (namedRaw) {
        const mapped = namedRaw
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
          .map((part) => {
            const asMatch = part.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
            return asMatch ? `${asMatch[1]}: ${asMatch[2]}` : part;
          })
          .join(', ');
        if (mapped) {
          statements.push(`${indent}const { ${mapped} } = ${targetGlobal};`);
        }
      }
      return statements.join('\n') || full;
    }
  );
  out = out.replace(
    /^([ \t]*)import\s+(['"])([^'"]+)\2\s*;?/gm,
    (full, indent: string, _q: string, spec: string) => {
      const targetGlobal = resolveGlobalForImportSpecifier(spec);
      return targetGlobal ? `${indent}/* offline global ${targetGlobal} */` : full;
    }
  );
  return out;
}

export function isOfflineInterceptedUrl(url: string): boolean {
  return Boolean(matchOfflineCdnEntry(url));
}

export function rewriteCdnToOfflineVendor(html: string, vendorOriginPrefix: string): string {
  const prefix = vendorOriginPrefix.endsWith('/') ? vendorOriginPrefix : `${vendorOriginPrefix}/`;
  let out = rewriteInlineEsmImports(html);

  out = out.replace(
    /<script\b([^>]*?)\bsrc\s*=\s*(["'])([^"']+)\2([^>]*)>/gi,
    (full, before: string, _q: string, srcVal: string, after: string) => {
      const entry = matchOfflineCdnEntry(srcVal);
      if (!entry) return full;
      let attrs = `${before} ${after}`
        .replace(/\s*\bintegrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/\s*\bcrossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '')
        .replace(/\s*\bdefer\b(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '')
        .replace(/\s*\basync\b(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '');
      if (entry.localPath === 'three.min.js' || entry.localPath === 'gsap.min.js') {
        attrs = attrs.replace(/\s*\btype\s*=\s*(?:"module"|'module'|module\b)/gi, '');
      }
      const cleanAttrs = attrs.replace(/\s+/g, ' ').trim();
      return cleanAttrs
        ? `<script ${cleanAttrs} src="${prefix}${entry.localPath}">`
        : `<script src="${prefix}${entry.localPath}">`;
    }
  );

  out = out.replace(/https?:\/\/[^\s"'`)>]+/gi, (fullUrl) => {
    const entry = matchOfflineCdnEntry(fullUrl);
    return entry ? `${prefix}${entry.localPath}` : fullUrl;
  });
  out = out.replace(/(['"])\/vendor\/([^'"]+)\1/g, (_m, q: string, rel: string) => `${q}${prefix}${rel}${q}`);
  return out;
}

export function parseVariablesSchema(variablesJson: string): ProjectVariableSchema[] {
  try {
    const parsed = JSON.parse(variablesJson || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    const items: ProjectVariableSchema[] = [];
    for (const [key, rawVal] of Object.entries(parsed)) {
      if (typeof rawVal === 'number') {
        items.push({
          key,
          label: key.replace(/[_-]+/g, ' '),
          type: 'number',
          value: rawVal,
          min: 0,
          max: Math.max(100, Math.abs(rawVal) * 2),
          step: Number.isInteger(rawVal) ? 1 : 0.1
        });
      } else if (typeof rawVal === 'string') {
        const isColor = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(rawVal.trim());
        items.push({
          key,
          label: key.replace(/[_-]+/g, ' '),
          type: isColor ? 'color' : 'text',
          value: rawVal
        });
      }
    }
    return items;
  } catch (err) {
    console.warn('[HyperDroid] Failed to parse variables schema JSON:', err);
    return [];
  }
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildSandboxCspMeta(vendorPrefix: string): string {
  let cspOrigin = "'self'";
  try {
    if (/^https?:\/\//i.test(vendorPrefix)) {
      cspOrigin = new URL(vendorPrefix).origin;
    }
  } catch (err) {
    console.warn('[HyperDroid] Invalid vendorOriginPrefix URL for CSP:', err);
  }
  const extraOrigin = cspOrigin !== "'self'" ? ` ${cspOrigin}` : '';
  const policy = [
    `default-src 'self' blob: data: ${cspOrigin}`,
    `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: ${cspOrigin}`,
    `style-src 'self' 'unsafe-inline' blob: ${cspOrigin}`,
    `img-src 'self' data: blob:${extraOrigin}`,
    `media-src 'self' data: blob: ${cspOrigin}`,
    `font-src 'self' data: blob: ${cspOrigin}`,
    `connect-src 'self' blob: data: ${cspOrigin}`,
    `object-src 'none'`,
    `base-uri 'none'`,
    `form-action 'none'`
  ].join('; ');
  return `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(policy)}" />`;
}

function replaceTagOutsideComments(
  html: string,
  tagName: 'head' | 'html',
  replacer: (attrs: string) => string
): string | null {
  const tokenRe = new RegExp(`<!--([\\s\\S]*?)-->|<(${tagName})(?=[\\s>])([^>]*)>`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html)) !== null) {
    if (m[2]) {
      const attrs = m[3] || '';
      const inserted = replacer(attrs);
      return html.slice(0, m.index) + inserted + html.slice(m.index + m[0].length);
    }
  }
  return null;
}

export function buildExecutableHtml(
  project: HyperProject,
  sandboxScript: string,
  options: {
    forNativeRender?: boolean;
    vendorOriginPrefix?: string;
    mediaAliases?: MediaAlias[];
  } = {}
): string {
  const vendorPrefix = options.vendorOriginPrefix ?? '/vendor/';
  const aliases = options.mediaAliases ?? project.mediaAliases;

  let baseHtml =
    project.codeMode === 'single-html'
      ? ensureHtmlDocument(project.singleHtml)
      : composeSplitToSingleHtml(project.indexHtml, project.styleCss, project.scriptJs);

  baseHtml = rewriteCdnToOfflineVendor(baseHtml, vendorPrefix);

  let varsObject: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(project.variablesJson || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      varsObject = parsed as Record<string, unknown>;
    }
  } catch (err) {
    console.warn('[HyperDroid] Invalid variablesJson in buildExecutableHtml, falling back to empty object:', err);
    varsObject = {};
  }
  for (const [k, v] of Object.entries(varsObject)) {
    const tokenRe = new RegExp(`\\{\\{\\s*${escapeRegExp(k)}\\s*\\}\\}`, 'g');
    const escapedVal = escapeHtml(String(v));
    baseHtml = baseHtml.replace(tokenRe, () => escapedVal);
  }

  const aliasMap: Record<string, string> = {};
  for (const media of aliases) {
    const normalizedAlias = media.alias.startsWith('./') ? media.alias : `./${media.alias}`;
    const targetUri = options.forNativeRender
      ? `https://appassets.androidplatform.net/media/${encodeURIComponent(normalizedAlias.slice(2))}`
      : media.uri;
    aliasMap[normalizedAlias] = targetUri;
    aliasMap[normalizedAlias.slice(2)] = targetUri;
    if (!options.forNativeRender && media.uri) {
      const escaped = escapeRegExp(normalizedAlias);
      const quotedRe = new RegExp(`(['"\`])${escaped}\\1`, 'g');
      const cssUrlRe = new RegExp(`(url\\(\\s*)${escaped}(\\s*\\))`, 'gi');
      baseHtml = baseHtml
        .replace(quotedRe, (_m, q: string) => `${q}${targetUri}${q}`)
        .replace(cssUrlRe, (_m, open: string, close: string) => `${open}${targetUri}${close}`);
    }
  }

  const transparentCss = project.transparentOverlay
    ? `<style data-hyperdroid-transparent>
html, body {
  background: transparent !important;
  background-color: transparent !important;
}
</style>`
    : '';

  const safeDurationSec =
    Number.isFinite(project.durationSec) && project.durationSec >= 0.5 ? project.durationSec : 10;
  const nativeBootFlags = options.forNativeRender
    ? `window.__HYPERDROID_NATIVE_RENDER__ = true;
window.__HYPERDROID_DURATION_SEC__ = ${safeDurationSec};
window.__HYPERDROID_AUDIO_CAPTURE__ = true;
`
    : `window.__HYPERDROID_NATIVE_RENDER__ = false;
window.__HYPERDROID_DURATION_SEC__ = ${safeDurationSec};
`;

  const bootstrapScript = `<script data-hyperdroid-sandbox>
${nativeBootFlags}window.__HYPER_VARS__ = ${safeInlineJson(varsObject)};
window.__HYPER_MEDIA_MAP__ = ${safeInlineJson(aliasMap)};
${sandboxScript}
if (window.__HYPERDROID__) {
  window.__HYPERDROID__.setSeed(${Math.trunc(project.seed)});
  window.__HYPERDROID__.setFps(${Math.max(1, Math.round(project.fps))});
  if (typeof window.__HYPERDROID__.setDuration === 'function') {
    window.__HYPERDROID__.setDuration(${safeDurationSec});
  }
}
</script>`;

  const cspMeta = buildSandboxCspMeta(vendorPrefix);
  const offlineFontsLink = `<link rel="stylesheet" href="${vendorPrefix}offline-fonts.css" />`;
  const hasThreeScript = /<script\b[^>]*\bsrc\s*=\s*["'][^"']*three\.min\.js(?:[?#][^"']*)?["']/i.test(baseHtml);
  const hasGsapScript = /<script\b[^>]*\bsrc\s*=\s*["'][^"']*gsap\.min\.js(?:[?#][^"']*)?["']/i.test(baseHtml);
  const autoVendorTags: string[] = [];
  if (/\bTHREE\b/.test(baseHtml) && !hasThreeScript) {
    autoVendorTags.push(`<script data-hyperdroid-vendor="three" src="${vendorPrefix}three.min.js"></script>`);
  }
  if (/\bgsap\b/i.test(baseHtml) && !hasGsapScript) {
    autoVendorTags.push(`<script data-hyperdroid-vendor="gsap" src="${vendorPrefix}gsap.min.js"></script>`);
  }
  const autoVendorBlock = autoVendorTags.length > 0 ? `${autoVendorTags.join('\n')}\n` : '';
  const hasViewportMeta = /<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*>/i.test(baseHtml);
  const viewportMeta = options.forNativeRender && !hasViewportMeta
    ? '<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />\n'
    : '';

  const headInjection = `${cspMeta}\n${viewportMeta}${bootstrapScript}\n${autoVendorBlock}${offlineFontsLink}\n${transparentCss}`;
  const withHead = replaceTagOutsideComments(baseHtml, 'head', (attrs) => `<head${attrs}>\n${headInjection}`);
  if (withHead !== null) {
    baseHtml = withHead;
  } else {
    const withHtml = replaceTagOutsideComments(
      baseHtml,
      'html',
      (attrs) => `<html${attrs}>\n<head>\n${headInjection}\n</head>`
    );
    baseHtml =
      withHtml !== null
        ? withHtml
        : `<!doctype html><html><head>\n${headInjection}\n</head><body>${baseHtml}</body></html>`;
  }

  return baseHtml;
}

function ensureHtmlDocument(html: string): string {
  if (/<html[\s>]/i.test(html)) return html;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }</style>
</head>
<body>
${html}
</body>
</html>`;
}

export function composeSplitToSingleHtml(htmlBody: string, css: string, js: string): string {
  const cleanBody = /<body[\s>]/i.test(htmlBody)
    ? htmlBody
    : `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body>
${htmlBody}
</body>
</html>`;

  const safeCss = css.replace(/<\/style/gi, '<\\/style');
  const safeJs = js.replace(/<\/script/gi, '<\\/script');

  let withCss = cleanBody;
  if (safeCss.trim()) {
    const styleBlock = `<style>\n${safeCss}\n</style>`;
    if (/<\/head>/i.test(cleanBody)) {
      withCss = cleanBody.replace(/<\/head>/i, () => `${styleBlock}\n</head>`);
    } else if (/<body[\s>]/i.test(cleanBody)) {
      withCss = cleanBody.replace(/<body([\s>])/i, (_m, sep: string) => `<head>\n${styleBlock}\n</head>\n<body${sep}`);
    } else {
      withCss = `${styleBlock}\n${cleanBody}`;
    }
  }

  if (!safeJs.trim()) return withCss;
  const scriptBlock = `<script>\n${safeJs}\n</script>`;
  if (/<\/body>/i.test(withCss)) {
    return withCss.replace(/<\/body>/i, () => `${scriptBlock}\n</body>`);
  }
  return `${withCss}\n${scriptBlock}`;
}

export function splitSingleHtmlToTabs(singleHtml: string): {
  indexHtml: string;
  styleCss: string;
  scriptJs: string;
} {
  const styles: string[] = [];
  const scripts: string[] = [];
  let stripped = singleHtml.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, body: string) => {
    if (body.trim()) styles.push(body.trim());
    return '';
  });
  stripped = stripped.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (full, attrs: string, body: string) => {
    if (/\bsrc\s*=/i.test(attrs)) return full;
    if (body.trim()) scripts.push(body.trim());
    return '';
  });
  const bodyMatch = stripped.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const indexHtml = (bodyMatch ? bodyMatch[1] : stripped).trim() || '<div id="app" class="stage"></div>';
  return {
    indexHtml,
    styleCss: styles.join('\n\n'),
    scriptJs: scripts.join('\n\n')
  };
}

function isValidJsonObject(input: string): boolean {
  try {
    const parsed = JSON.parse(input);
    return Boolean(parsed) && typeof parsed === 'object' && !Array.isArray(parsed);
  } catch (err) {
    // Expected when inspecting partial or non-object JSON snippets
    void err;
    return false;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
