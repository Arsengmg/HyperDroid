import { create } from 'zustand';
import {
  BUILT_IN_AI_SKILLS,
  loadAiSkills,
  saveAiSkills,
  type AiSkill,
  type AiSkillCategory
} from '../data/aiSkills';
import {
  DEFAULT_MODEL_QUEUE,
  loadAiSettings,
  loadDailyUsage,
  saveAiSettings,
  type AiStudioMode,
  type AiStudioSettings,
  type GeminiDailyUsage,
  type GeminiModelInfo
} from '../services/geminiClient';
import { analyzeLibrariesAndUrls, splitSingleHtmlToTabs } from '../engine/aiCodeNormalizer';
import { extractAndValidateHtml, syncHtmlTotalDuration } from '../services/aiStudioService';
import { DEFAULT_MOTION_BLUR, NEUTRAL_COLOR_GRADE, type AspectRatioId, type HyperProject, type SandboxErrorPayload } from '../types/project';
import { selectActiveProject, useStudioStore } from './useStudioStore';

export const MAX_AI_UNDO_SNAPSHOTS = 15;
export const MAX_AUTOFIX_ATTEMPTS = 3;

export interface AiUndoSnapshot {
  id: string;
  createdAt: number;
  label: string;
  codeMode: HyperProject['codeMode'];
  singleHtml: string;
  indexHtml: string;
  styleCss: string;
  scriptJs: string;
  durationSec: number;
  aspectRatio: AspectRatioId;
  detectedLibraries: string[];
  transparentOverlay: boolean;
}

export interface AiChatEntry {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  modelUsed?: string;
  createdAt: number;
}

export type AiSettingsTab = 'connection' | 'skills';

interface AiStudioState {
  settings: AiStudioSettings;
  skills: AiSkill[];
  dailyUsage: GeminiDailyUsage;

  undoStackByProject: Record<string, AiUndoSnapshot[]>;
  chatHistoryByProject: Record<string, AiChatEntry[]>;
  autoFixTrackerByProject: Record<string, { signature: string; count: number }>;

  createModalOpen: boolean;
  assistantOpen: boolean;
  settingsOpen: boolean;
  settingsTab: AiSettingsTab;

  isGenerating: boolean;
  statusMessage: string | null;
  activeModelName: string | null;
  lastError: { message: string; suggestBridge?: boolean } | null;
  pendingAutoFix: SandboxErrorPayload | null;

  setMode: (mode: AiStudioMode) => void;
  setApiKey: (apiKey: string) => void;
  clearApiKey: () => void;
  setAvailableModels: (models: GeminiModelInfo[], autoUpdateQueue?: boolean) => void;
  moveModelInQueue: (index: number, direction: -1 | 1) => void;
  addModelToQueue: (modelId: string) => void;
  removeModelFromQueue: (modelId: string) => void;
  resetModelQueue: () => void;
  refreshDailyUsage: () => void;

  toggleSkill: (id: string) => void;
  addCustomSkill: (input: { name: string; description: string; instruction: string; category?: AiSkillCategory }) => void;
  updateCustomSkill: (id: string, patch: { name?: string; description?: string; instruction?: string }) => void;
  deleteCustomSkill: (id: string) => void;
  resetBuiltInSkills: () => void;

  consumeAutoFixAttempt: (projectId: string, signature: string) => { allowed: boolean; attempt: number; maxAttempts: number };
  resetAutoFixTracker: (projectId: string) => void;
  clearProjectAiState: (projectId: string) => void;

  openCreateModal: () => void;
  closeCreateModal: () => void;
  openAssistant: () => void;
  closeAssistant: () => void;
  openSettings: (tab?: AiSettingsTab) => void;
  closeSettings: () => void;
  setPendingAutoFix: (err: SandboxErrorPayload | null) => void;

  setGenerationState: (patch: {
    isGenerating?: boolean;
    statusMessage?: string | null;
    activeModelName?: string | null;
    lastError?: { message: string; suggestBridge?: boolean } | null;
  }) => void;

  appendChatMessage: (projectId: string, entry: Omit<AiChatEntry, 'id' | 'createdAt'>) => void;
  pushUndoSnapshot: (projectId: string, label: string) => void;
  undoLastAiChange: (projectId: string) => boolean;

  applyAiResultToNewProject: (
    rawOutput: string,
    opts: {
      name?: string;
      aspectRatio: AspectRatioId;
      durationSec: number;
      label: string;
    }
  ) => { ok: true; projectId: string } | { ok: false; error: string };

  applyAiResultToActiveProject: (
    rawOutput: string,
    opts: {
      label: string;
      expectedProjectId?: string;
      aspectRatio?: AspectRatioId;
      durationSec?: number;
    }
  ) => { ok: true } | { ok: false; error: string };
}

function makeUuid(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
}

export const useAiStudioStore = create<AiStudioState>((set, get) => ({
  settings: loadAiSettings(),
  skills: loadAiSkills(),
  dailyUsage: loadDailyUsage(),

  undoStackByProject: {},
  chatHistoryByProject: {},
  autoFixTrackerByProject: {},

  createModalOpen: false,
  assistantOpen: false,
  settingsOpen: false,
  settingsTab: 'connection',

  isGenerating: false,
  statusMessage: null,
  activeModelName: null,
  lastError: null,
  pendingAutoFix: null,

  setMode: (mode) => {
    const next = { ...get().settings, mode };
    saveAiSettings(next);
    set({ settings: next, lastError: null });
  },

  setApiKey: (apiKey) => {
    const clean = apiKey.trim();
    const next = { ...get().settings, apiKey: clean };
    saveAiSettings(next);
    set({ settings: next });
  },

  clearApiKey: () => {
    const next: AiStudioSettings = {
      ...get().settings,
      apiKey: '',
      availableModels: [],
      mode: 'bridge'
    };
    saveAiSettings(next);
    set({ settings: next, lastError: null });
  },

  setAvailableModels: (models, autoUpdateQueue = true) => {
    const current = get().settings;
    let nextQueue = current.modelQueue;
    if (autoUpdateQueue && models.length > 0) {
      const validIds = new Set(models.map((m) => m.id));
      const preserved = current.modelQueue.filter((id) => validIds.has(id));
      const additions = models.map((m) => m.id).filter((id) => !preserved.includes(id));
      nextQueue = [...preserved, ...additions].slice(0, 5);
    }
    const next = { ...current, availableModels: models, modelQueue: nextQueue };
    saveAiSettings(next);
    set({ settings: next });
  },

  moveModelInQueue: (index, direction) => {
    const queue = [...get().settings.modelQueue];
    const targetIdx = index + direction;
    if (index < 0 || index >= queue.length || targetIdx < 0 || targetIdx >= queue.length) return;
    const temp = queue[index];
    queue[index] = queue[targetIdx];
    queue[targetIdx] = temp;
    const next = { ...get().settings, modelQueue: queue };
    saveAiSettings(next);
    set({ settings: next });
  },

  addModelToQueue: (modelId) => {
    const clean = modelId.trim();
    if (!clean) return;
    const queue = get().settings.modelQueue;
    if (queue.includes(clean)) return;
    const next = { ...get().settings, modelQueue: [...queue, clean] };
    saveAiSettings(next);
    set({ settings: next });
  },

  removeModelFromQueue: (modelId) => {
    const queue = get().settings.modelQueue;
    if (queue.length <= 1) return;
    const next = { ...get().settings, modelQueue: queue.filter((id) => id !== modelId) };
    saveAiSettings(next);
    set({ settings: next });
  },

  resetModelQueue: () => {
    const next = { ...get().settings, modelQueue: [...DEFAULT_MODEL_QUEUE] };
    saveAiSettings(next);
    set({ settings: next });
  },

  refreshDailyUsage: () => {
    set({ dailyUsage: loadDailyUsage() });
  },

  toggleSkill: (id) => {
    const nextSkills = get().skills.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s));
    saveAiSkills(nextSkills);
    set({ skills: nextSkills });
  },

  addCustomSkill: (input) => {
    const name = input.name.trim().slice(0, 80);
    const instruction = input.instruction.trim();
    if (!name || !instruction) return;
    const nextSkill: AiSkill = {
      id: `custom-skill-${makeUuid()}`,
      name,
      category: input.category ?? 'Kustom',
      description: input.description.trim().slice(0, 160) || 'Aturan AI kustom buatan pengguna.',
      enabled: true,
      isBuiltIn: false,
      instruction
    };
    const nextSkills = [...get().skills, nextSkill];
    saveAiSkills(nextSkills);
    set({ skills: nextSkills });
  },

  updateCustomSkill: (id, patch) => {
    const nextSkills = get().skills.map((s) => {
      if (s.id !== id || s.isBuiltIn) return s;
      return {
        ...s,
        name: patch.name !== undefined ? patch.name.trim().slice(0, 80) || s.name : s.name,
        description: patch.description !== undefined ? patch.description.trim().slice(0, 160) : s.description,
        instruction: patch.instruction !== undefined ? patch.instruction.trim() || s.instruction : s.instruction
      };
    });
    saveAiSkills(nextSkills);
    set({ skills: nextSkills });
  },

  deleteCustomSkill: (id) => {
    const builtInIds = new Set(BUILT_IN_AI_SKILLS.map((b) => b.id));
    if (builtInIds.has(id)) return;
    const nextSkills = get().skills.filter((s) => s.id !== id);
    saveAiSkills(nextSkills);
    set({ skills: nextSkills });
  },

  resetBuiltInSkills: () => {
    const customs = get().skills.filter((s) => !s.isBuiltIn);
    const nextSkills = [...BUILT_IN_AI_SKILLS.map((b) => ({ ...b })), ...customs];
    saveAiSkills(nextSkills);
    set({ skills: nextSkills });
  },

  consumeAutoFixAttempt: (projectId, signature) => {
    const cur = get().autoFixTrackerByProject[projectId];
    const nextCount = cur && cur.signature === signature ? cur.count + 1 : 1;
    if (nextCount > MAX_AUTOFIX_ATTEMPTS) {
      return { allowed: false, attempt: nextCount, maxAttempts: MAX_AUTOFIX_ATTEMPTS };
    }
    set((state) => ({
      autoFixTrackerByProject: {
        ...state.autoFixTrackerByProject,
        [projectId]: { signature, count: nextCount }
      }
    }));
    return { allowed: true, attempt: nextCount, maxAttempts: MAX_AUTOFIX_ATTEMPTS };
  },

  resetAutoFixTracker: (projectId) => {
    set((state) => {
      if (!state.autoFixTrackerByProject[projectId]) return state;
      const next = { ...state.autoFixTrackerByProject };
      delete next[projectId];
      return { autoFixTrackerByProject: next };
    });
  },

  clearProjectAiState: (projectId) => {
    set((state) => {
      const nextUndo = { ...state.undoStackByProject };
      const nextChat = { ...state.chatHistoryByProject };
      const nextTracker = { ...state.autoFixTrackerByProject };
      delete nextUndo[projectId];
      delete nextChat[projectId];
      delete nextTracker[projectId];
      return {
        undoStackByProject: nextUndo,
        chatHistoryByProject: nextChat,
        autoFixTrackerByProject: nextTracker,
        pendingAutoFix: null
      };
    });
  },

  openCreateModal: () => set({ createModalOpen: true, lastError: null, statusMessage: null }),
  closeCreateModal: () => set({ createModalOpen: false, isGenerating: false, statusMessage: null }),
  openAssistant: () => set({ assistantOpen: true, lastError: null, statusMessage: null }),
  closeAssistant: () => set({ assistantOpen: false, isGenerating: false, statusMessage: null, pendingAutoFix: null }),
  openSettings: (tab = 'connection') => set({ settingsOpen: true, settingsTab: tab }),
  closeSettings: () => set({ settingsOpen: false }),
  setPendingAutoFix: (pendingAutoFix) => set({ pendingAutoFix }),

  setGenerationState: (patch) =>
    set((state) => ({
      isGenerating: patch.isGenerating ?? state.isGenerating,
      statusMessage: patch.statusMessage !== undefined ? patch.statusMessage : state.statusMessage,
      activeModelName: patch.activeModelName !== undefined ? patch.activeModelName : state.activeModelName,
      lastError: patch.lastError !== undefined ? patch.lastError : state.lastError
    })),

  appendChatMessage: (projectId, entry) =>
    set((state) => {
      const cur = state.chatHistoryByProject[projectId] || [];
      const next: AiChatEntry = {
        ...entry,
        id: `msg-${makeUuid()}`,
        createdAt: Date.now()
      };
      return {
        chatHistoryByProject: {
          ...state.chatHistoryByProject,
          [projectId]: [...cur.slice(-39), next]
        }
      };
    }),

  pushUndoSnapshot: (projectId, label) => {
    const studio = useStudioStore.getState();
    const target = studio.projects.find((p) => p.id === projectId);
    if (!target) return;

    const snap: AiUndoSnapshot = {
      id: `undo-${makeUuid()}`,
      createdAt: Date.now(),
      label: label.slice(0, 60) || 'Revisi AI',
      codeMode: target.codeMode,
      singleHtml: target.singleHtml,
      indexHtml: target.indexHtml,
      styleCss: target.styleCss,
      scriptJs: target.scriptJs,
      durationSec: target.durationSec,
      aspectRatio: target.aspectRatio,
      detectedLibraries: [...target.detectedLibraries],
      transparentOverlay: target.transparentOverlay
    };

    set((state) => {
      const existing = state.undoStackByProject[projectId] || [];
      const top = existing[existing.length - 1];
      if (
        top &&
        top.codeMode === snap.codeMode &&
        top.singleHtml === snap.singleHtml &&
        top.indexHtml === snap.indexHtml &&
        top.styleCss === snap.styleCss &&
        top.scriptJs === snap.scriptJs &&
        top.durationSec === snap.durationSec &&
        top.aspectRatio === snap.aspectRatio
      ) {
        return state;
      }
      return {
        undoStackByProject: {
          ...state.undoStackByProject,
          [projectId]: [...existing.slice(-(MAX_AI_UNDO_SNAPSHOTS - 1)), snap]
        }
      };
    });
  },

  undoLastAiChange: (projectId) => {
    const stack = get().undoStackByProject[projectId] || [];
    const studio = useStudioStore.getState();
    if (studio.activeProjectId !== projectId) {
      studio.setStatusBanner({ kind: 'info', text: 'Proyek aktif tidak cocok dengan riwayat AI yang dipilih.' });
      return false;
    }
    if (stack.length === 0) {
      studio.setStatusBanner({ kind: 'info', text: 'Belum ada riwayat perubahan AI untuk di-undo.' });
      return false;
    }

    const latest = stack[stack.length - 1];
    const remaining = stack.slice(0, -1);

    studio.updateActiveProject(
      {
        codeMode: latest.codeMode,
        singleHtml: latest.singleHtml,
        indexHtml: latest.indexHtml,
        styleCss: latest.styleCss,
        scriptJs: latest.scriptJs,
        durationSec: latest.durationSec,
        aspectRatio: latest.aspectRatio,
        detectedLibraries: latest.detectedLibraries,
        transparentOverlay: latest.transparentOverlay
      },
      { recordHistory: false, reload: true }
    );
    studio.setSandboxError(null);
    studio.setStatusBanner({ kind: 'pass', text: `Dikembalikan ke versi sebelum "${latest.label}".` });

    set((state) => {
      const nextTracker = { ...state.autoFixTrackerByProject };
      delete nextTracker[projectId];
      return {
        undoStackByProject: {
          ...state.undoStackByProject,
          [projectId]: remaining
        },
        autoFixTrackerByProject: nextTracker
      };
    });
    return true;
  },

  applyAiResultToNewProject: (rawOutput, opts) => {
    const extracted = extractAndValidateHtml(rawOutput);
    if (!extracted.ok) {
      return { ok: false, error: extracted.error };
    }

    const safeDuration = Number.isFinite(opts.durationSec) && opts.durationSec >= 0.5 ? opts.durationSec : 15;
    const syncedHtml = syncHtmlTotalDuration(extracted.html, safeDuration);
    const { detectedLibraries } = analyzeLibrariesAndUrls(syncedHtml);
    const cleanName = (opts.name?.trim() || opts.label || 'Proyek AI').slice(0, 120);
    const projectId = `proj-${makeUuid()}`;

    const isRootTransparent = /(?:html|body)[^{]*\{[^}]*background(?:-color)?\s*:\s*transparent/i.test(syncedHtml);

    const newProject: HyperProject = {
      id: projectId,
      name: cleanName,
      updatedAt: Date.now(),
      codeMode: 'single-html',
      singleHtml: syncedHtml,
      indexHtml: '',
      styleCss: '',
      scriptJs: '',
      variablesJson: '{}',
      aspectRatio: opts.aspectRatio,
      fps: 30,
      durationSec: safeDuration,
      seed: Math.floor(Math.random() * 900000) + 100000,
      transparentOverlay: isRootTransparent,
      colorGrade: { ...NEUTRAL_COLOR_GRADE },
      motionBlur: { ...DEFAULT_MOTION_BLUR },
      mediaAliases: [],
      beatMarkers: [],
      detectedLibraries,
      sourceOrigin: 'paste-ai'
    };

    const studio = useStudioStore.getState();
    studio.importProject(newProject);
    studio.setCurrentTimeSec(0);
    studio.setPlaying(false);
    studio.setActiveScreen('timeline');
    studio.setStatusBanner({ kind: 'pass', text: `Proyek "${cleanName}" dibuat & siap di Editor.` });

    return { ok: true, projectId };
  },

  applyAiResultToActiveProject: (rawOutput, opts) => {
    const extracted = extractAndValidateHtml(rawOutput);
    if (!extracted.ok) {
      return { ok: false, error: extracted.error };
    }

    const studio = useStudioStore.getState();
    const active = selectActiveProject(studio);
    if (!active) {
      return { ok: false, error: 'Tidak ada proyek aktif untuk diperbarui.' };
    }
    if (opts.expectedProjectId && active.id !== opts.expectedProjectId) {
      return {
        ok: false,
        error: 'Proyek aktif telah berpindah saat AI memproses. Perubahan dibatalkan agar tidak menimpa proyek lain.'
      };
    }

    const targetDuration =
      opts.durationSec && Number.isFinite(opts.durationSec) && opts.durationSec >= 0.5
        ? opts.durationSec
        : active.durationSec;
    const syncedHtml = syncHtmlTotalDuration(extracted.html, targetDuration);

    get().pushUndoSnapshot(active.id, opts.label);

    const { detectedLibraries } = analyzeLibrariesAndUrls(syncedHtml);
    const tabPatch =
      active.codeMode === 'split-tabs'
        ? {
            codeMode: 'split-tabs' as const,
            singleHtml: syncedHtml,
            ...splitSingleHtmlToTabs(syncedHtml)
          }
        : {
            codeMode: 'single-html' as const,
            singleHtml: syncedHtml
          };
    studio.updateActiveProject(
      {
        ...tabPatch,
        detectedLibraries,
        ...(opts.aspectRatio ? { aspectRatio: opts.aspectRatio } : {}),
        ...(opts.durationSec && Number.isFinite(opts.durationSec) && opts.durationSec >= 0.5
          ? { durationSec: opts.durationSec }
          : {})
      },
      { recordHistory: true, reload: true }
    );
    studio.setSandboxError(null);
    studio.setStatusBanner({ kind: 'pass', text: `Perubahan AI diterapkan (${opts.label}).` });

    return { ok: true };
  }
}));
