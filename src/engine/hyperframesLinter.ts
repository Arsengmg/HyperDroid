import type { HyperProject, LintFinding } from '../types/project';
import { applySourceHtmlToProject, getActiveSourceHtml } from './hyperframesContract';

export function stripCommentsAndStringsForLoopScan(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/(^|[^:\\])\/\/[^\r\n]*/g, '$1 ')
    .replace(/(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1/g, '""');
}

export function lintHyperframesProject(project: HyperProject): LintFinding[] {
  const findings: LintFinding[] = [];
  const html = getActiveSourceHtml(project);
  const fullSource =
    project.codeMode === 'single-html'
      ? project.singleHtml
      : `${project.indexHtml}\n${project.styleCss}\n${project.scriptJs}`;

  // HF001: Root composition contract
  if (!/data-composition-id\s*=/i.test(html) && !/window\.__timelines/i.test(fullSource)) {
    findings.push({
      id: 'hf-001',
      ruleId: 'HF001',
      severity: 'warn',
      title: 'Composition root attributes optional/missing',
      detail: 'No data-composition-id or window.__timelines registration detected. Sandbox will auto-harvest gsap.globalTimeline and CSS animations.',
      fixHint: 'Add data-composition-id="main" and data-duration on the root container for strict HyperFrames Studio parity.',
      autoFixable: true
    });
  }

  // HF002: .clip elements without data-start or data-duration
  const clipTagRe = /<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*\bclass\s*=\s*["'][^"']*\bclip\b[^"']*["'][^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = clipTagRe.exec(html)) !== null) {
    const attrs = m[2];
    if (!/\bdata-start\s*=/i.test(attrs) || !/\bdata-duration\s*=/i.test(attrs)) {
      findings.push({
        id: `hf-002-${m.index}`,
        ruleId: 'HF002',
        severity: 'error',
        title: 'Timed .clip missing data-start or data-duration',
        detail: `Element <${m[1]}> has class="clip" without both data-start and data-duration attributes.`,
        fixHint: 'Add data-start="0" and data-duration="4" so timeline tracks can scrub and render accurately.',
        autoFixable: true
      });
    }
  }

  // HF003: Non-deterministic Date.now() or repeat: -1
  if (/\brepeat\s*:\s*-1\b/.test(fullSource)) {
    findings.push({
      id: 'hf-003-repeat',
      ruleId: 'HF003',
      severity: 'warn',
      title: 'Infinite GSAP repeat: -1 detected',
      detail: 'Infinite repeats prevent bounded timeline duration detection and can loop past composition end.',
      fixHint: 'Replace repeat: -1 with a finite repeat count matching your project duration.',
      autoFixable: true
    });
  }

  // HF004: Tweening display/visibility/autoAlpha on .clip
  if (/gsap\.(?:to|from|fromTo)\s*\(\s*["'][^"']*\.clip[^"']*["'][^)]*(?:display|visibility|autoAlpha)/i.test(fullSource)) {
    findings.push({
      id: 'hf-004',
      ruleId: 'HF004',
      severity: 'error',
      title: 'Forbidden visibility/display tween on .clip',
      detail: 'Tweening display, visibility, or autoAlpha directly on a .clip element conflicts with HyperFrames clip windowing.',
      fixHint: 'Animate opacity/transform on a child element inside the .clip wrapper instead.',
      autoFixable: false
    });
  }

  // HF005: <audio> missing id
  const audioRe = /<audio\b([^>]*)>/gi;
  while ((m = audioRe.exec(html)) !== null) {
    if (!/\bid\s*=/i.test(m[1])) {
      findings.push({
        id: `hf-005-${m.index}`,
        ruleId: 'HF005',
        severity: 'error',
        title: '<audio> element missing id attribute',
        detail: 'HyperFrames audio mixing requires every <audio> tag to have a stable id.',
        fixHint: 'Add id="bgm-main" or manage audio in the Media Alias Manager.',
        autoFixable: true
      });
    }
  }

  // HF006: Media autoplay / crossorigin / raw play()
  if (/<(?:audio|video)\b[^>]*(?:\bautoplay\b|\bcrossorigin\b)/i.test(html)) {
    findings.push({
      id: 'hf-006',
      ruleId: 'HF006',
      severity: 'error',
      title: 'Forbidden autoplay or crossorigin on media element',
      detail: 'Framework-owned media sync prohibits raw autoplay or crossorigin attributes that break offline asset loading.',
      fixHint: 'Remove autoplay and crossorigin from <audio>/<video> tags.',
      autoFixable: true
    });
  }

  // HF007: Leading slash asset paths (/assets/...)
  if (/(?:src|href)\s*=\s*["']\/assets\//i.test(html)) {
    findings.push({
      id: 'hf-007',
      ruleId: 'HF007',
      severity: 'warn',
      title: 'Leading slash on asset path (/assets/...)',
      detail: 'Absolute root paths fail when bundled inside Android WebViewAssetLoader sub-paths.',
      fixHint: 'Use relative paths (./file or assets/file) instead of /assets/.',
      autoFixable: true
    });
  }

  // HF008: Blocking infinite loops
  const loopScanSource = stripCommentsAndStringsForLoopScan(fullSource);
  if (/\bwhile\s*\(\s*true\s*\)|\bfor\s*\(\s*;\s*;\s*\)/.test(loopScanSource)) {
    const hasBreakOrReturn = /\b(?:break|return|yield|await)\b/.test(loopScanSource);
    findings.push({
      id: 'hf-008',
      ruleId: 'HF008',
      severity: hasBreakOrReturn ? 'warn' : 'error',
      title: 'Unbounded synchronous loop detected',
      detail: 'while(true) or for(;;) stalls the 5000ms WebView render fence if it never yields or exits.',
      fixHint: 'Remove synchronous infinite loops.',
      autoFixable: false
    });
  }

  return findings;
}

export function autoFixHyperframesContract(project: HyperProject): Partial<HyperProject> {
  let html = getActiveSourceHtml(project);
  let js = project.scriptJs;

  // Fix HF002: add default data-start / data-duration on .clip tags missing them
  html = html.replace(
    /<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*\bclass\s*=\s*["'][^"']*\bclip\b[^"']*["'][^>]*?)(\s*\/?)>/gi,
    (_full, tag, attrs, selfClose: string) => {
      let nextAttrs = attrs;
      if (!/\bdata-start\s*=/i.test(nextAttrs)) nextAttrs += ' data-start="0"';
      if (!/\bdata-duration\s*=/i.test(nextAttrs)) nextAttrs += ` data-duration="${project.durationSec}"`;
      return `<${tag}${nextAttrs}${selfClose}>`;
    }
  );

  // Fix HF005: add id to <audio> tags without id
  let audioSeq = 1;
  html = html.replace(/<audio\b([^>]*)>/gi, (_full, attrs) => {
    if (/\bid\s*=/i.test(attrs)) return `<audio${attrs}>`;
    return `<audio id="audio-${audioSeq++}"${attrs}>`;
  });

  // Fix HF006: strip autoplay & crossorigin (even when both appear on the same tag)
  html = html.replace(/<(audio|video)\b([^>]*)>/gi, (_full, tag, attrs) => {
    const cleaned = attrs.replace(/\s+\b(?:autoplay|crossorigin)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '');
    return `<${tag}${cleaned}>`;
  });

  // Fix HF007: leading /assets/ -> assets/
  html = html.replace(/((?:src|href)\s*=\s*["'])\/assets\//gi, '$1assets/');

  // Fix HF003: repeat: -1 -> repeat: 2
  html = html.replace(/\brepeat\s*:\s*-1\b/g, 'repeat: 2');
  js = js.replace(/\brepeat\s*:\s*-1\b/g, 'repeat: 2');

  // Fix HF001: add data-composition-id on body (or root element in split-tabs) if missing
  if (!/data-composition-id\s*=/i.test(html)) {
    if (/<body\b([^>]*)>/i.test(html)) {
      html = html.replace(
        /<body\b([^>]*)>/i,
        (_m, attrs: string) => `<body${attrs} data-composition-id="main" data-duration="${project.durationSec}" data-fps="${project.fps}">`
      );
    } else if (/<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*?)(\s*\/?)>/i.test(html)) {
      html = html.replace(
        /<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*?)(\s*\/?)>/i,
        (_m, tag: string, attrs: string, selfClose: string) =>
          `<${tag}${attrs} data-composition-id="main" data-duration="${project.durationSec}" data-fps="${project.fps}"${selfClose}>`
      );
    } else {
      html = `<div id="app" data-composition-id="main" data-duration="${project.durationSec}" data-fps="${project.fps}">${html}</div>`;
    }
  }

  return {
    ...applySourceHtmlToProject(project, html),
    ...(project.codeMode === 'split-tabs' ? { scriptJs: js } : {})
  };
}
