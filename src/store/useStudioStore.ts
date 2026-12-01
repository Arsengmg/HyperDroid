import { create } from 'zustand';
import {
  DEFAULT_MOTION_BLUR,
  NEUTRAL_COLOR_GRADE,
  type AspectRatioId,
  type BeatMarker,
  type CanvasZoom,
  type CodeMode,
  type ColorGradeSettings,
  type DeviceCapabilities,
  type HyperProject,
  type MediaAlias,
  type MotionBlurSettings,
  type RenderTelemetry,
  type SandboxErrorPayload,
  type SelectedElementInfo,
  type StudioTheme,
  type StudioTool,
  type WifiServerState
} from '../types/project';
import { REGISTRY_BLOCKS } from '../engine/blocksRegistry';
import { extractAiResponseCode } from '../engine/aiCodeNormalizer';
import {
  applySourceHtmlToProject,
  deleteClipInHtml,
  duplicateClipInHtml,
  getActiveSourceHtml,
  insertClipBlockIntoHtml,
  patchClipTimingInHtml,
  patchElementPropsInHtml,
  splitClipInHtml
} from '../engine/hyperframesContract';
import { autoFixHyperframesContract } from '../engine/hyperframesLinter';

export type StudioScreen = 'hub' | 'timeline' | 'layers' | 'code' | 'audio' | 'presets';
export type BeatGridDivision = '1/4' | '1/8' | '1/16';

const STORAGE_KEY = 'hyperdroid_projects_v22';
const THEME_STORAGE_KEY = 'hyperdroid_theme_v22';
const MAX_HISTORY = 50;

function migrateProject(raw: Partial<HyperProject>): HyperProject {
  const base = REGISTRY_BLOCKS[0].projectTemplate;
  return {
    ...base,
    ...raw,
    colorGrade: raw.colorGrade ? { ...NEUTRAL_COLOR_GRADE, ...raw.colorGrade } : { ...NEUTRAL_COLOR_GRADE },
    motionBlur: raw.motionBlur ? { ...DEFAULT_MOTION_BLUR, ...raw.motionBlur } : { ...DEFAULT_MOTION_BLUR },
    mediaAliases: (raw.mediaAliases || []).filter((m) => !m.uri.startsWith('blob:')),
    beatMarkers: raw.beatMarkers || [],
    detectedLibraries: raw.detectedLibraries || []
  };
}

function loadSavedProjects(): HyperProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('hyperdroid_projects_v21');
    if (!raw) return [cloneProject(REGISTRY_BLOCKS[0].projectTemplate)];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((p) => migrateProject(p as Partial<HyperProject>));
    }
  } catch (err) {
    console.warn('[HyperDroid Store] Failed to load saved projects from storage:', err);
  }
  return [cloneProject(REGISTRY_BLOCKS[0].projectTemplate)];
}

function loadTheme(): StudioTheme {
  try {
    const t = localStorage.getItem(THEME_STORAGE_KEY);
    return t === 'paper' ? 'paper' : 'graphite';
  } catch (err) {
    console.warn('[HyperDroid Store] Failed to load theme preference:', err);
    return 'graphite';
  }
}

function writeProjectsToStorage(projects: HyperProject[]): void {
  try {
    const serializable = projects.map((p) => ({
      ...p,
      mediaAliases: p.mediaAliases.filter((m) => !m.uri.startsWith('blob:'))
    }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
  } catch (err) {
    console.warn('[HyperDroid Store] Failed to persist projects to storage:', err);
  }
}

// Hot-path edits (typing, slider drags) are coalesced so JSON.stringify of every project
// doesn't block the main thread per keystroke. Flushed on app hide and before any immediate save.
const SAVE_DEBOUNCE_MS = 400;
let pendingProjects: HyperProject[] | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function flushPendingProjectSave(): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (pendingProjects) {
    const toWrite = pendingProjects;
    pendingProjects = null;
    writeProjectsToStorage(toWrite);
  }
}

function scheduleProjectSave(projects: HyperProject[]): void {
  pendingProjects = projects;
  if (saveTimer !== null) return;
  saveTimer = setTimeout(flushPendingProjectSave, SAVE_DEBOUNCE_MS);
}

function saveProjectsSafe(projects: HyperProject[]): void {
  pendingProjects = null;
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  writeProjectsToStorage(projects);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('pagehide', flushPendingProjectSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingProjectSave();
  });
}

function cloneProject(src: HyperProject, nameOverride?: string): HyperProject {
  return {
    ...src,
    id: `proj-${crypto.randomUUID().slice(0, 8)}`,
    name: nameOverride ?? src.name,
    updatedAt: Date.now(),
    colorGrade: { ...src.colorGrade },
    motionBlur: { ...src.motionBlur },
    mediaAliases: src.mediaAliases.map((m) => ({ ...m })),
    beatMarkers: src.beatMarkers.map((b) => ({ ...b }))
  };
}

const INITIAL_TELEMETRY: RenderTelemetry = {
  jobId: null,
  stage: 'IDLE',
  currentFrame: 0,
  totalFrames: 0,
  currentSegment: 0,
  totalSegments: 0,
  renderFps: 0,
  elapsedMs: 0,
  etaMs: 0,
  thermalStatus: 'NOMINAL',
  thermalDelayMs: 0,
  availRamMb: 0,
  outputUri: null,
  outputPath: null,
  errorMessage: null
};

const INITIAL_WIFI: WifiServerState = {
  running: false,
  port: 8765,
  urls: [],
  token: '',
  lastReceivedName: null,
  lastReceivedAt: null,
  error: null
};

export interface StudioState {
  projects: HyperProject[];
  activeProjectId: string;
  historyPast: HyperProject[];
  historyFuture: HyperProject[];

  theme: StudioTheme;
  activeScreen: StudioScreen;
  inspectorSheetOpen: boolean;
  snapToGrid: boolean;
  showCanvasGrid: boolean;
  masterGainDb: number;
  masterMuted: boolean;
  monoSum: boolean;
  tapBpm: number;
  beatGridDivision: BeatGridDivision;

  activeTool: StudioTool;
  canvasZoom: CanvasZoom;
  timelineZoomPxPerSec: number;
  showSafeGuides: boolean;
  currentTimeSec: number;
  isPlaying: boolean;
  previewRevision: number;

  selectedClipId: string | null;
  selectedElement: SelectedElementInfo | null;
  sandboxError: SandboxErrorPayload | null;
  statusBanner: { kind: 'info' | 'pass' | 'error'; text: string } | null;

  capabilities: DeviceCapabilities;
  telemetry: RenderTelemetry;
  wifiState: WifiServerState;

  promptModalOpen: boolean;
  wifiModalOpen: boolean;
  lintModalOpen: boolean;

  setTheme: (theme: StudioTheme) => void;
  setActiveScreen: (screen: StudioScreen) => void;
  setInspectorSheetOpen: (open: boolean) => void;
  toggleSnapToGrid: () => void;
  toggleCanvasGrid: () => void;
  setMasterGainDb: (db: number) => void;
  toggleMasterMuted: () => void;
  toggleMonoSum: () => void;
  setTapBpm: (bpm: number) => void;
  setBeatGridDivision: (div: BeatGridDivision) => void;
  generateQuantizedBeatMarkers: (bpm: number, division: BeatGridDivision) => void;
  clearBeatMarkers: () => void;
  setActiveTool: (tool: StudioTool) => void;
  setCanvasZoom: (zoom: CanvasZoom) => void;
  setTimelineZoomPxPerSec: (px: number) => void;
  toggleSafeGuides: () => void;

  setActiveProject: (id: string) => void;
  createFromTemplate: (templateId: string) => void;
  createFromAiPaste: (rawText: string, projectName?: string) => void;
  importProject: (project: HyperProject) => void;
  deleteProject: (id: string) => void;

  updateActiveProject: (patch: Partial<HyperProject>, options?: { recordHistory?: boolean; reload?: boolean }) => void;
  undo: () => void;
  redo: () => void;

  setCodeMode: (mode: CodeMode) => void;
  setAspectRatio: (ratio: AspectRatioId) => void;
  setColorGrade: (patch: Partial<ColorGradeSettings>) => void;
  setMotionBlur: (patch: Partial<MotionBlurSettings>) => void;

  setCurrentTimeSec: (sec: number) => void;
  stepFrame: (deltaFrames: number) => void;
  setPlaying: (playing: boolean) => void;
  reloadPreview: () => void;

  setSelectedClipId: (clipId: string | null) => void;
  setSelectedElement: (el: SelectedElementInfo | null) => void;
  updateClipTiming: (clipId: string, startSec: number, durationSec: number, trackIndex?: number) => void;
  splitClipAtPlayhead: (clipId: string) => void;
  duplicateClip: (clipId: string) => void;
  deleteClip: (clipId: string) => void;
  insertBlockClip: (clipSnippet: string, label?: string) => void;
  commitElementProps: (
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
  ) => void;
  applyAutoFixContract: () => void;

  setSandboxError: (err: SandboxErrorPayload | null) => void;
  setStatusBanner: (banner: { kind: 'info' | 'pass' | 'error'; text: string } | null) => void;

  addBeatMarkerAtCurrentTime: (label?: string) => void;
  removeBeatMarker: (markerId: string) => void;

  addMediaAlias: (alias: MediaAlias) => void;
  updateMediaAlias: (aliasId: string, patch: Partial<MediaAlias>) => void;
  removeMediaAlias: (aliasId: string) => void;

  setPromptModalOpen: (open: boolean) => void;
  setWifiModalOpen: (open: boolean) => void;
  setLintModalOpen: (open: boolean) => void;
  setCapabilities: (caps: DeviceCapabilities) => void;
  setTelemetry: (telemetry: RenderTelemetry) => void;
  setWifiState: (wifi: WifiServerState) => void;
}

const initialProjects = loadSavedProjects();

export const useStudioStore = create<StudioState>((set, get) => ({
  projects: initialProjects,
  activeProjectId: initialProjects[0].id,
  historyPast: [],
  historyFuture: [],

  theme: loadTheme(),
  activeScreen: 'timeline',
  inspectorSheetOpen: false,
  snapToGrid: true,
  showCanvasGrid: false,
  masterGainDb: 0,
  masterMuted: false,
  monoSum: false,
  tapBpm: 120,
  beatGridDivision: '1/4',

  activeTool: 'select',
  canvasZoom: 'fit',
  timelineZoomPxPerSec: 64,
  showSafeGuides: false,
  currentTimeSec: 0,
  isPlaying: false,
  previewRevision: 1,

  selectedClipId: null,
  selectedElement: null,
  sandboxError: null,
  statusBanner: null,

  capabilities: {
    isNative: false,
    platform: 'web',
    selectedCodec: 'WEB PREVIEW',
    hardwareAccelerated: false,
    hevcSupported: false,
    maxWidth: 3840,
    maxHeight: 2160,
    freeStorageBytes: 0,
    totalRamBytes: 0,
    availRamBytes: 0,
    thermalStatus: 'NOT_APPLICABLE_WEB',
    androidSdkInt: 0
  },
  telemetry: INITIAL_TELEMETRY,
  wifiState: INITIAL_WIFI,

  promptModalOpen: false,
  wifiModalOpen: false,
  lintModalOpen: false,

  setTheme: (theme) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (err) {
      console.warn('[HyperDroid Store] Failed to persist theme preference:', err);
    }
    set({ theme });
  },
  setActiveScreen: (activeScreen) =>
    set({
      activeScreen,
      inspectorSheetOpen: activeScreen === 'layers' ? true : false
    }),
  setInspectorSheetOpen: (inspectorSheetOpen) =>
    set((state) => ({
      inspectorSheetOpen,
      activeScreen:
        !inspectorSheetOpen && state.activeScreen === 'layers' ? 'timeline' : state.activeScreen
    })),
  toggleSnapToGrid: () => set({ snapToGrid: !get().snapToGrid }),
  toggleCanvasGrid: () => set({ showCanvasGrid: !get().showCanvasGrid }),
  setMasterGainDb: (db) => set({ masterGainDb: Math.max(-24, Math.min(6, Math.round(db * 2) / 2)) }),
  toggleMasterMuted: () => set({ masterMuted: !get().masterMuted }),
  toggleMonoSum: () => set({ monoSum: !get().monoSum }),
  setTapBpm: (bpm) => set({ tapBpm: Math.max(40, Math.min(240, Math.round(bpm))) }),
  setBeatGridDivision: (beatGridDivision) => set({ beatGridDivision }),
  generateQuantizedBeatMarkers: (bpm, division) => {
    const active = selectActiveProject(get());
    const clampedBpm = Math.max(40, Math.min(240, bpm));
    const mult = division === '1/16' ? 0.25 : division === '1/8' ? 0.5 : 1;
    const stepSec = (60 / clampedBpm) * mult;
    const markers: BeatMarker[] = [];
    for (let i = 0; i < 4096; i += 1) {
      const t = Math.round(i * stepSec * 1000) / 1000;
      if (t > active.durationSec) break;
      markers.push({
        id: `bm-${i + 1}-${crypto.randomUUID().slice(0, 4)}`,
        timeSec: t,
        label: `B${i + 1}`
      });
    }
    get().updateActiveProject({ beatMarkers: markers });
    set({
      tapBpm: Math.round(clampedBpm),
      beatGridDivision: division,
      statusBanner: { kind: 'pass', text: `Generated ${markers.length} beat markers @ ${Math.round(clampedBpm)} BPM (${division}).` }
    });
  },
  clearBeatMarkers: () => {
    get().updateActiveProject({ beatMarkers: [] });
    set({ statusBanner: { kind: 'info', text: 'Cleared beat markers from timeline.' } });
  },
  setActiveTool: (activeTool) => set({ activeTool }),
  setCanvasZoom: (canvasZoom) => set({ canvasZoom }),
  setTimelineZoomPxPerSec: (px) => set({ timelineZoomPxPerSec: Math.max(24, Math.min(180, px)) }),
  toggleSafeGuides: () => set({ showSafeGuides: !get().showSafeGuides }),

  setActiveProject: (id) =>
    set({
      activeProjectId: id,
      activeScreen: get().activeScreen === 'hub' ? 'timeline' : get().activeScreen,
      historyPast: [],
      historyFuture: [],
      currentTimeSec: 0,
      isPlaying: false,
      selectedClipId: null,
      selectedElement: null,
      sandboxError: null,
      previewRevision: get().previewRevision + 1
    }),

  createFromTemplate: (templateId) => {
    const block = REGISTRY_BLOCKS.find((b) => b.projectTemplate.id === templateId || b.id === templateId);
    const tpl = block?.projectTemplate ?? REGISTRY_BLOCKS[0].projectTemplate;
    const next = cloneProject(tpl);
    const updated = [next, ...get().projects];
    saveProjectsSafe(updated);
    set({
      projects: updated,
      activeProjectId: next.id,
      activeScreen: 'timeline',
      inspectorSheetOpen: false,
      historyPast: [],
      historyFuture: [],
      currentTimeSec: 0,
      isPlaying: false,
      selectedClipId: null,
      selectedElement: null,
      sandboxError: null,
      previewRevision: get().previewRevision + 1,
      statusBanner: { kind: 'pass', text: `Loaded composition: ${next.name}` }
    });
  },

  createFromAiPaste: (rawText, projectName) => {
    const extracted = extractAiResponseCode(rawText);
    const safeName = (projectName?.trim() || `AI Paste (${extracted.detectedLibraries[0] || 'HTML'})`).slice(0, 120);
    const rawDur = extracted.suggestedDurationSec ?? 10;
    const safeDur = Number.isFinite(rawDur) ? Math.max(0.5, rawDur) : 10;
    const next: HyperProject = {
      id: `proj-${crypto.randomUUID().slice(0, 8)}`,
      name: safeName,
      updatedAt: Date.now(),
      codeMode: extracted.codeMode,
      singleHtml: extracted.singleHtml,
      indexHtml: extracted.indexHtml,
      styleCss: extracted.styleCss,
      scriptJs: extracted.scriptJs,
      variablesJson: extracted.variablesJson,
      aspectRatio: extracted.suggestedAspectRatio ?? '9:16',
      fps: 30,
      durationSec: safeDur,
      seed: Math.floor(Math.random() * 900000) + 100000,
      transparentOverlay: /background\s*:\s*transparent/i.test(extracted.singleHtml + extracted.styleCss),
      colorGrade: { ...NEUTRAL_COLOR_GRADE },
      motionBlur: { ...DEFAULT_MOTION_BLUR },
      mediaAliases: [],
      beatMarkers: [],
      detectedLibraries: extracted.detectedLibraries,
      sourceOrigin: 'paste-ai'
    };
    const updated = [next, ...get().projects];
    saveProjectsSafe(updated);
    set({
      projects: updated,
      activeProjectId: next.id,
      activeScreen: 'timeline',
      inspectorSheetOpen: false,
      historyPast: [],
      historyFuture: [],
      currentTimeSec: 0,
      isPlaying: false,
      selectedClipId: null,
      selectedElement: null,
      sandboxError: null,
      previewRevision: get().previewRevision + 1,
      statusBanner: { kind: 'pass', text: `Extracted AI code: ${extracted.summary}` }
    });
  },

  importProject: (project) => {
    const normalized = migrateProject(project);
    const updated = [normalized, ...get().projects];
    saveProjectsSafe(updated);
    set({
      projects: updated,
      activeProjectId: normalized.id,
      activeScreen: 'timeline',
      inspectorSheetOpen: false,
      historyPast: [],
      historyFuture: [],
      currentTimeSec: 0,
      isPlaying: false,
      selectedClipId: null,
      selectedElement: null,
      sandboxError: null,
      previewRevision: get().previewRevision + 1,
      statusBanner: { kind: 'pass', text: `Imported project: ${normalized.name}` }
    });
  },

  deleteProject: (id) => {
    const remaining = get().projects.filter((p) => p.id !== id);
    const nextList = remaining.length > 0 ? remaining : [cloneProject(REGISTRY_BLOCKS[0].projectTemplate)];
    saveProjectsSafe(nextList);
    const nextActive = nextList.some((p) => p.id === get().activeProjectId)
      ? get().activeProjectId
      : nextList[0].id;
    set({
      projects: nextList,
      activeProjectId: nextActive,
      historyPast: [],
      historyFuture: [],
      currentTimeSec: 0,
      isPlaying: false,
      selectedClipId: null,
      selectedElement: null,
      sandboxError: null,
      previewRevision: get().previewRevision + 1
    });
  },

  updateActiveProject: (patch, options) => {
    const { projects, activeProjectId, historyPast, previewRevision } = get();
    const current = projects.find((p) => p.id === activeProjectId);
    if (!current) return;

    const sanitizedPatch: Partial<HyperProject> = { ...patch };
    if (typeof sanitizedPatch.name === 'string') {
      sanitizedPatch.name = (sanitizedPatch.name.trim() || current.name).slice(0, 120);
    }
    if (sanitizedPatch.fps !== undefined) {
      sanitizedPatch.fps = Number.isFinite(sanitizedPatch.fps)
        ? Math.max(1, Math.min(60, Math.round(sanitizedPatch.fps)))
        : current.fps;
    }
    if (sanitizedPatch.durationSec !== undefined) {
      sanitizedPatch.durationSec = Number.isFinite(sanitizedPatch.durationSec) && sanitizedPatch.durationSec > 0
        ? Math.max(0.5, sanitizedPatch.durationSec)
        : current.durationSec;
    }

    const record = options?.recordHistory ?? true;
    const nextPast = record
      ? [...historyPast.slice(-(MAX_HISTORY - 1)), cloneProject(current, current.name)]
      : historyPast;

    const updated = projects.map((p) =>
      p.id === activeProjectId ? { ...p, ...sanitizedPatch, updatedAt: Date.now() } : p
    );
    scheduleProjectSave(updated);
    set({
      projects: updated,
      ...(record ? { historyPast: nextPast, historyFuture: [] } : {}),
      ...(options?.reload ? { previewRevision: previewRevision + 1 } : {})
    });
  },

  undo: () => {
    const { historyPast, historyFuture, projects, activeProjectId, previewRevision } = get();
    if (historyPast.length === 0) return;
    const current = projects.find((p) => p.id === activeProjectId);
    const prev = historyPast[historyPast.length - 1];
    const nextPast = historyPast.slice(0, -1);
    const nextFuture = current ? [cloneProject(current, current.name), ...historyFuture].slice(0, MAX_HISTORY) : historyFuture;

    const restored: HyperProject = { ...prev, id: activeProjectId };
    const updated = projects.map((p) => (p.id === activeProjectId ? restored : p));
    saveProjectsSafe(updated);
    set({
      projects: updated,
      historyPast: nextPast,
      historyFuture: nextFuture,
      previewRevision: previewRevision + 1
    });
  },

  redo: () => {
    const { historyPast, historyFuture, projects, activeProjectId, previewRevision } = get();
    if (historyFuture.length === 0) return;
    const current = projects.find((p) => p.id === activeProjectId);
    const next = historyFuture[0];
    const nextFuture = historyFuture.slice(1);
    const nextPast = current ? [...historyPast, cloneProject(current, current.name)].slice(-MAX_HISTORY) : historyPast;

    const restored: HyperProject = { ...next, id: activeProjectId };
    const updated = projects.map((p) => (p.id === activeProjectId ? restored : p));
    saveProjectsSafe(updated);
    set({
      projects: updated,
      historyPast: nextPast,
      historyFuture: nextFuture,
      previewRevision: previewRevision + 1
    });
  },

  setCodeMode: (mode) => {
    const active = selectActiveProject(get());
    if (active.codeMode === mode) return;
    get().updateActiveProject({ codeMode: mode }, { reload: true });
  },

  setAspectRatio: (aspectRatio) => {
    get().updateActiveProject({ aspectRatio });
  },

  setColorGrade: (patch) => {
    const active = selectActiveProject(get());
    get().updateActiveProject({ colorGrade: { ...active.colorGrade, ...patch } });
  },

  setMotionBlur: (patch) => {
    const active = selectActiveProject(get());
    get().updateActiveProject({ motionBlur: { ...active.motionBlur, ...patch } });
  },

  setCurrentTimeSec: (sec) => {
    if (!Number.isFinite(sec)) {
      set({ currentTimeSec: 0 });
      return;
    }
    const active = selectActiveProject(get());
    const maxSec = Number.isFinite(active.durationSec) && active.durationSec > 0 ? active.durationSec : 0;
    set({ currentTimeSec: Math.max(0, Math.min(maxSec, sec)) });
  },

  stepFrame: (deltaFrames) => {
    const active = selectActiveProject(get());
    const safeDelta = Number.isFinite(deltaFrames) ? deltaFrames : 0;
    const safeFps = Number.isFinite(active.fps) && active.fps > 0 ? active.fps : 30;
    const safeMax = Number.isFinite(active.durationSec) && active.durationSec > 0 ? active.durationSec : 0;
    const cur = Number.isFinite(get().currentTimeSec) ? get().currentTimeSec : 0;
    const frameDur = 1 / safeFps;
    const next = Math.max(0, Math.min(safeMax, cur + safeDelta * frameDur));
    set({ isPlaying: false, currentTimeSec: next });
  },

  setPlaying: (isPlaying) => set({ isPlaying }),
  reloadPreview: () => set({ sandboxError: null, previewRevision: get().previewRevision + 1 }),

  setSelectedClipId: (selectedClipId) => set({ selectedClipId }),
  setSelectedElement: (selectedElement) => set({ selectedElement }),

  updateClipTiming: (clipId, startSec, durationSec, trackIndex) => {
    if (!Number.isFinite(startSec) || !Number.isFinite(durationSec)) return;
    const active = selectActiveProject(get());
    const html = getActiveSourceHtml(active);
    const safeStart = Math.max(0, startSec);
    const safeDur = Math.max(0.2, durationSec);
    const nextHtml = patchClipTimingInHtml(html, clipId, safeStart, safeDur, trackIndex);
    if (nextHtml === html) return;
    get().updateActiveProject(applySourceHtmlToProject(active, nextHtml), { reload: true });
  },

  splitClipAtPlayhead: (clipId) => {
    const active = selectActiveProject(get());
    const html = getActiveSourceHtml(active);
    const nextHtml = splitClipInHtml(html, clipId, get().currentTimeSec);
    if (nextHtml === html) {
      set({ statusBanner: { kind: 'info', text: 'Move playhead inside the clip bounds to split.' } });
      return;
    }
    get().updateActiveProject(applySourceHtmlToProject(active, nextHtml), { reload: true });
    set({ statusBanner: { kind: 'pass', text: `Split clip ${clipId} at ${get().currentTimeSec.toFixed(2)}s` } });
  },

  duplicateClip: (clipId) => {
    const active = selectActiveProject(get());
    const html = getActiveSourceHtml(active);
    const nextHtml = duplicateClipInHtml(html, clipId);
    if (nextHtml === html) return;
    get().updateActiveProject(applySourceHtmlToProject(active, nextHtml), { reload: true });
  },

  deleteClip: (clipId) => {
    const active = selectActiveProject(get());
    const html = getActiveSourceHtml(active);
    const nextHtml = deleteClipInHtml(html, clipId);
    if (nextHtml === html) return;
    get().updateActiveProject(applySourceHtmlToProject(active, nextHtml), { reload: true });
    set({ selectedClipId: null, selectedElement: null });
  },

  insertBlockClip: (clipSnippet, label) => {
    const active = selectActiveProject(get());
    const startStr = get().currentTimeSec.toFixed(2);
    const stamped = clipSnippet
      .replace(/data-start="[^"]*"/i, `data-start="${startStr}"`)
      .replace(/id="([^"]*)"/i, `id="$1-${Date.now().toString(36).slice(-3)}"`);
    const html = getActiveSourceHtml(active);
    const nextHtml = insertClipBlockIntoHtml(html, stamped);
    get().updateActiveProject(applySourceHtmlToProject(active, nextHtml), { reload: true });
    set({ statusBanner: { kind: 'pass', text: `Inserted ${label || 'block'} at ${startStr}s` } });
  },

  commitElementProps: (elementId, patch) => {
    const active = selectActiveProject(get());
    const html = getActiveSourceHtml(active);
    const nextHtml = patchElementPropsInHtml(html, elementId, patch);
    if (nextHtml === html) return;
    get().updateActiveProject(applySourceHtmlToProject(active, nextHtml));
  },

  applyAutoFixContract: () => {
    const active = selectActiveProject(get());
    const patch = autoFixHyperframesContract(active);
    get().updateActiveProject(patch, { reload: true });
    set({ statusBanner: { kind: 'pass', text: 'Applied automatic HyperFrames contract fixes.' } });
  },

  setSandboxError: (sandboxError) => set({ sandboxError }),
  setStatusBanner: (statusBanner) => set({ statusBanner }),

  addBeatMarkerAtCurrentTime: (label) => {
    const active = selectActiveProject(get());
    const t = Math.round(get().currentTimeSec * 100) / 100;
    const nextMarker: BeatMarker = {
      id: `bm-${crypto.randomUUID().slice(0, 6)}`,
      timeSec: t,
      label: label?.trim() || `CUE ${active.beatMarkers.length + 1}`
    };
    const nextMarkers = [...active.beatMarkers, nextMarker].sort((a, b) => a.timeSec - b.timeSec);
    get().updateActiveProject({ beatMarkers: nextMarkers });
  },

  removeBeatMarker: (markerId) => {
    const active = selectActiveProject(get());
    get().updateActiveProject({
      beatMarkers: active.beatMarkers.filter((m) => m.id !== markerId)
    });
  },

  addMediaAlias: (alias) => {
    const active = selectActiveProject(get());
    const filtered = active.mediaAliases.filter((m) => m.alias !== alias.alias);
    get().updateActiveProject({ mediaAliases: [...filtered, alias] }, { reload: true });
  },

  updateMediaAlias: (aliasId, patch) => {
    const active = selectActiveProject(get());
    const safePatch = { ...patch };
    if (safePatch.volume !== undefined) {
      safePatch.volume = Number.isFinite(safePatch.volume)
        ? Math.max(0, Math.min(1.5, safePatch.volume))
        : 1.0;
    }
    if (safePatch.startTimeSec !== undefined) {
      safePatch.startTimeSec = Number.isFinite(safePatch.startTimeSec)
        ? Math.max(0, Math.min(active.durationSec, safePatch.startTimeSec))
        : 0;
    }
    get().updateActiveProject({
      mediaAliases: active.mediaAliases.map((m) => (m.id === aliasId ? { ...m, ...safePatch } : m))
    });
  },

  removeMediaAlias: (aliasId) => {
    const active = selectActiveProject(get());
    const target = active.mediaAliases.find((m) => m.id === aliasId);
    if (target && target.uri.startsWith('blob:')) {
      URL.revokeObjectURL(target.uri);
    }
    get().updateActiveProject(
      { mediaAliases: active.mediaAliases.filter((m) => m.id !== aliasId) },
      { reload: true }
    );
  },

  setPromptModalOpen: (promptModalOpen) => set({ promptModalOpen }),
  setWifiModalOpen: (wifiModalOpen) => set({ wifiModalOpen }),
  setLintModalOpen: (lintModalOpen) => set({ lintModalOpen }),
  setCapabilities: (capabilities) => set({ capabilities }),
  setTelemetry: (telemetry) => set({ telemetry }),
  setWifiState: (wifiState) => set({ wifiState })
}));

export function selectActiveProject(state: StudioState): HyperProject {
  return state.projects.find((p) => p.id === state.activeProjectId) ?? state.projects[0];
}
