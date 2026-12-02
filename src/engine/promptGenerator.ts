import type { HyperProject } from '../types/project';
import { getPresetDimensions } from './preflightAudit';

export interface PromptOptions {
  includeVariablesSchema: boolean;
  transparentAmvMode: boolean;
  includeBeatMarkers: boolean;
}

export function generateUniversalAiPrompt(project: HyperProject, options: PromptOptions): string {
  const dims = getPresetDimensions(project.aspectRatio, '1080p');
  const mediaLines =
    project.mediaAliases.length > 0
      ? project.mediaAliases.map((m) => `- \`${m.alias}\` (${m.kind}: ${m.fileName})`).join('\n')
      : '- (No local media files attached yet. Use procedural SVG, Canvas 2D, WebGL, or GSAP.)';

  const beatLine =
    options.includeBeatMarkers && project.beatMarkers.length > 0
      ? `\nBeat / Lyric Sync Timestamps (seconds):\n${project.beatMarkers
          .map((b) => `- ${b.timeSec.toFixed(2)}s : ${b.label}`)
          .join('\n')}\n`
      : '';

  const transparentInstruction = options.transparentAmvMode
    ? `- Keep \`html, body { background: transparent !important; }\` so HyperDroid Layer 0 native MP4 background footage shows beneath your overlay.`
    : `- Fill the viewport cleanly (\`width: 100vw; height: 100vh; overflow: hidden;\`) with an intentional palette or WebGL scene.`;

  const variablesInstruction = options.includeVariablesSchema
    ? `\n5. Output a separate \`\`\`json block for \`variables.json\` and bind elements via \`data-var-text="key"\` and \`window.__HYPER_VARS__\`.`
    : '';

  return `Create a deterministic, HyperFrames-contract HTML/CSS/JS composition for **HyperDroid Mobile Studio**.

TARGET SPECIFICATION:
- Aspect Ratio: ${project.aspectRatio} (${dims.width}x${dims.height}px)
- Frame Rate: ${project.fps} FPS | Duration: ${project.durationSec}s
- Offline Bundled Libraries Ready (no internet required):
  * GSAP 3 + TextPlugin + MotionPathPlugin
  * Three.js + HyperShaders (/vendor/hyper-shaders.js: domain-warp, ridged-burn, whip-pan, sdf-iris, ripple-waves, gravitational-lens, cinematic-zoom)
  * Anime.js, Lottie-Web, Inter & IBM Plex Mono fonts

ATTACHED LOCAL MEDIA ALIASES:
${mediaLines}
${beatLine}
HYPERFRAMES COMPOSITION CONTRACT:
1. Output a **Single-File HTML** inside one \`\`\`html block.
2. Put \`data-composition-id="main" data-duration="${project.durationSec}" data-fps="${project.fps}"\` on \`<body>\`.
3. Wrap every timed visual element with \`class="clip"\`, \`id="..."\`, \`data-start="<sec>"\`, \`data-duration="<sec>"\`, and \`data-track-index="<lane>"\`.
4. Build one paused GSAP timeline and register \`window.__timelines = { main: tl };\`. Never use \`Date.now()\`, \`repeat: -1\`, \`while(true)\`, or animate \`display\`/\`visibility\` directly on \`.clip\`.
   - ${transparentInstruction}${variablesInstruction}`;
}
