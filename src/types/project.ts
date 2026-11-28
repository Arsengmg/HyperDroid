export type AspectRatioId = '9:16' | '16:9' | '21:9' | '1:1';

export type CodeMode = 'single-html' | 'split-tabs';

export type StudioTheme = 'graphite' | 'paper';

export type StudioTool = 'interact' | 'select';

export type CanvasZoom = 'fit' | 0.5 | 1 | 1.5;

export type TrackKind = 'graphics' | 'video' | 'audio' | 'captions';

export type MediaKind = 'audio-bgm' | 'audio-sfx' | 'video-bg' | 'image' | 'font';

export interface MediaAlias {
  id: string;
  /** Standard clean alias referenced by AI code, e.g. "./audio.mp3", "./bg1.mp4" */
  alias: string;
  fileName: string;
  kind: MediaKind;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  /** Native content:// or file:// URI on Android; blob: URL in browser preview */
  uri: string;
  /** For SFX tracks: start offset in seconds */
  startTimeSec?: number;
  /** Audio track gain 0.0 to 1.5 */
  volume?: number;
  /** Track mute state in Audio Engine */
  muted?: boolean;
  /** Track solo state in Audio Engine */
  solo?: boolean;
}

export interface BeatMarker {
  id: string;
  timeSec: number;
  label: string;
}

export interface ProjectVariableSchema {
  key: string;
  label: string;
  type: 'text' | 'color' | 'number';
  value: string | number;
  min?: number;
  max?: number;
  step?: number;
}

export interface ColorGradeSettings {
  presetName: string;
  exposure: number;    // -1.0 to +1.0 (0 neutral)
  contrast: number;    // 0.5 to 1.6 (1.0 neutral)
  saturation: number;  // 0.0 to 2.0 (1.0 neutral)
  temperature: number; // -0.5 to +0.5 (0 neutral)
  vignette: number;    // 0.0 to 0.8 (0 neutral)
}

export interface MotionBlurSettings {
  samples: 1 | 2 | 4;
  shutterAngle: number; // 0 to 360 (180 standard film shutter)
}

export interface TimelineClip {
  id: string;
  label: string;
  startSec: number;
  durationSec: number;
  trackIndex: number;
  trackKind: TrackKind;
  tagName: string;
}

export interface SelectedElementInfo {
  id: string;
  tagName: string;
  textContent: string;
  color: string;
  backgroundColor: string;
  fontSize: string;
  opacity: number;
  tx: number;
  ty: number;
  scale: number;
  rotateDeg: number;
  isClip: boolean;
  /** Normalized 0..1 bounding rect inside preview canvas */
  rect: { x: number; y: number; w: number; h: number };
}

export type LintSeverity = 'error' | 'warn';

export interface LintFinding {
  id: string;
  ruleId: string;
  severity: LintSeverity;
  title: string;
  detail: string;
  fixHint: string;
  autoFixable: boolean;
}

export interface HyperProject {
  id: string;
  name: string;
  updatedAt: number;
  codeMode: CodeMode;
  singleHtml: string;
  indexHtml: string;
  styleCss: string;
  scriptJs: string;
  variablesJson: string;
  aspectRatio: AspectRatioId;
  fps: number;
  durationSec: number;
  seed: number;
  transparentOverlay: boolean;
  colorGrade: ColorGradeSettings;
  motionBlur: MotionBlurSettings;
  mediaAliases: MediaAlias[];
  beatMarkers: BeatMarker[];
  detectedLibraries: string[];
  sourceOrigin: 'template' | 'paste-ai' | 'zip-import' | 'wifi-push' | 'blank';
}

export type RenderPresetId = 'quick-draft' | 'social-pro' | 'social-pro-60' | 'custom-pro';

export type VideoCodecId = 'h264' | 'hevc';

export interface RenderConfig {
  presetId: RenderPresetId;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  bitrateMbps: number;
  codec: VideoCodecId;
  transparentOverlay: boolean;
  bgVideoAlias: string | null;
  bgmAlias: string | null;
  seed: number;
  colorGrade: ColorGradeSettings;
  motionBlur: MotionBlurSettings;
  masterGainDb?: number;
  masterMuted?: boolean;
  monoSum?: boolean;
}

export type AuditSeverity = 'pass' | 'warn' | 'block';

export interface PreflightIssue {
  id: string;
  severity: AuditSeverity;
  code: string;
  title: string;
  detail: string;
  actionHint?: string;
}

export interface PreflightReport {
  canRender: boolean;
  alignedWidth: number;
  alignedHeight: number;
  totalFrames: number;
  estimatedBytes: number;
  issues: PreflightIssue[];
}

export interface DeviceCapabilities {
  isNative: boolean;
  platform: 'android' | 'web';
  selectedCodec: string;
  hardwareAccelerated: boolean;
  hevcSupported: boolean;
  maxWidth: number;
  maxHeight: number;
  freeStorageBytes: number;
  totalRamBytes: number;
  availRamBytes: number;
  thermalStatus: string;
  androidSdkInt: number;
}

export type RenderStage =
  | 'IDLE'
  | 'PREPARING'
  | 'RENDERING_FRAMES'
  | 'MIXING_AUDIO'
  | 'STITCHING_MP4'
  | 'SAVING_GALLERY'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'ERROR';

export interface RenderTelemetry {
  jobId: string | null;
  stage: RenderStage;
  currentFrame: number;
  totalFrames: number;
  currentSegment: number;
  totalSegments: number;
  renderFps: number;
  elapsedMs: number;
  etaMs: number;
  thermalStatus: string;
  thermalDelayMs: number;
  availRamMb: number;
  outputUri: string | null;
  outputPath: string | null;
  errorMessage: string | null;
  diagnostics?: string | null;
}

export interface WifiServerState {
  running: boolean;
  port: number;
  urls: string[];
  token: string;
  lastReceivedName: string | null;
  lastReceivedAt: number | null;
  error: string | null;
}

export interface SandboxErrorPayload {
  message: string;
  line: number;
  column: number;
  source: string;
}

export const NEUTRAL_COLOR_GRADE: ColorGradeSettings = {
  presetName: 'Neutral',
  exposure: 0,
  contrast: 1,
  saturation: 1,
  temperature: 0,
  vignette: 0
};

export const DEFAULT_MOTION_BLUR: MotionBlurSettings = {
  samples: 1,
  shutterAngle: 180
};
