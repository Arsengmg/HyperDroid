 import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { selectActiveProject, useStudioStore } from './store/useStudioStore';
import {
  probeDeviceCapabilities,
  subscribeRenderTelemetry,
  subscribeWifiProjectReceived,
  type WifiPushedProjectPayload
} from './engine/nativeBridge';
import { composeSplitToSingleHtml, extractAiResponseCode } from './engine/aiCodeNormalizer';
import { registerPreviewAudioElement, resumePreviewAudioContext } from './engine/audioMeterBridge';
import { StudioHeader } from './components/StudioHeader';
import { CanvasStage } from './components/CanvasStage';
import { NleTimeline } from './components/NleTimeline';
import { InspectorBody, InspectorSheet } from './components/InspectorSheet';
import { PromptGeneratorModal } from './components/PromptGeneratorModal';
import { WifiPushModal } from './components/WifiPushModal';
import { LintModal } from './components/LintModal';
import { AiCreateModal } from './components/AiCreateModal';
import { AiAssistantSheet } from './components/AiAssistantSheet';
import { AiSettingsSheet } from './components/AiSettingsSheet';
import { hasOpenDialog } from './components/useDialogA11y';
import { AudioIcon, CodeIcon, PresetsIcon, TimelineIcon } from './components/Icons';
import { useAiStudioStore } from './store/useAiStudioStore';

const ProjectHubScreen = lazy(() =>
  import('./components/ProjectHubScreen').then((m) => ({ default: m.ProjectHubScreen }))
);
const AiCodeScreen = lazy(() =>
  import('./components/AiCodeScreen').then((m) => ({ default: m.AiCodeScreen }))
);
const AudioEngineScreen = lazy(() =>
  import('./components/AudioEngineScreen').then((m) => ({ default: m.AudioEngineScreen }))
);
const PresetsExportScreen = lazy(() =>
  import('./components/PresetsExportScreen').then((m) => ({ default: m.PresetsExportScreen }))
);

const NAV_TABS = [
  {
    id: 'timeline' as const,
    label: 'Editor',
    icon: <TimelineIcon />,
    isActive: (s: string) => s === 'timeline'
  },
  {
    id: 'hub' as const,
    label: 'AI / Kode',
    icon: <CodeIcon />,
    isActive: (s: string) => s === 'hub' || s === 'code'
  },
  {
    id: 'audio' as const,
    label: 'Audio',
    icon: <AudioIcon />,
    isActive: (s: string) => s === 'audio'
  },
  {
    id: 'presets' as const,
    label: 'Export',
    icon: <PresetsIcon />,
    isActive: (s: string) => s === 'presets'
  }
];

export const App: React.FC = () => {
  const activeScreen = useStudioStore((s) => s.activeScreen);
  const statusBanner = useStudioStore((s) => s.statusBanner);
  const activeProject = useStudioStore(selectActiveProject);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const currentTimeSec = useStudioStore((s) => s.currentTimeSec);
  const masterGainDb = useStudioStore((s) => s.masterGainDb);
  const masterMuted = useStudioStore((s) => s.masterMuted);

  const setActiveScreen = useStudioStore((s) => s.setActiveScreen);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);
  const setCapabilities = useStudioStore((s) => s.setCapabilities);
  const setTelemetry = useStudioStore((s) => s.setTelemetry);
  const importProject = useStudioStore((s) => s.importProject);

  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const [pendingWifiPush, setPendingWifiPush] = useState<WifiPushedProjectPayload | null>(null);

  const bgmAlias = activeProject.mediaAliases.find((m) => m.kind === 'audio-bgm');
  const audioAliases = activeProject.mediaAliases.filter(
    (m) => m.kind === 'audio-bgm' || m.kind === 'audio-sfx'
  );
  const hasAnySolo = audioAliases.some((a) => Boolean(a.solo));

  useEffect(() => {
    registerPreviewAudioElement(bgmAudioRef.current);
    return () => {
      registerPreviewAudioElement(null);
    };
  }, [bgmAlias?.uri]);

  // Hoisted playback RAF clock so Audio screen & VU meters stay live across tab switches
  useEffect(() => {
    if (!isPlaying) return;
    resumePreviewAudioContext();
    let rafId = 0;
    let lastPerf = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastPerf) / 1000));
      lastPerf = now;
      const state = useStudioStore.getState();
      const active = selectActiveProject(state);
      const next = state.currentTimeSec + dt;
      if (next >= active.durationSec) {
        state.setCurrentTimeSec(0);
      } else {
        state.setCurrentTimeSec(next);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  // Sync hoisted preview BGM audio with master mixer & solo/mute flags
  useEffect(() => {
    const audio = bgmAudioRef.current;
    if (!audio || !bgmAlias?.uri) return;
    const isAudible = !masterMuted && !bgmAlias.muted && (!hasAnySolo || Boolean(bgmAlias.solo));
    const gainScalar = Math.pow(10, masterGainDb / 20);
    audio.muted = !isAudible;
    audio.volume = Math.min(1, Math.max(0, (bgmAlias.volume ?? 1) * gainScalar));

    const startOffset = bgmAlias.startTimeSec ?? 0;
    const localTime = Math.max(0, currentTimeSec - startOffset);

    if (isPlaying && currentTimeSec >= startOffset) {
      if (Math.abs(audio.currentTime - localTime) > 0.15) audio.currentTime = localTime;
      if (audio.paused) {
        void audio.play().catch((err) => {
          console.warn('[HyperDroid Audio Preview] play() deferred:', err);
        });
      }
    } else {
      if (!audio.paused) audio.pause();
      if (Math.abs(audio.currentTime - localTime) > 0.05) {
        try {
          audio.currentTime = localTime;
        } catch (err) {
          console.warn('[HyperDroid Audio Preview] seek deferred while metadata loads:', err);
        }
      }
    }
  }, [
    isPlaying,
    currentTimeSec,
    bgmAlias?.uri,
    bgmAlias?.volume,
    bgmAlias?.muted,
    bgmAlias?.solo,
    bgmAlias?.startTimeSec,
    masterGainDb,
    masterMuted,
    hasAnySolo
  ]);

  // Auto-dismiss non-error status banners after 3.5s so preview stage stays uncluttered
  useEffect(() => {
    if (!statusBanner || statusBanner.kind === 'error') return;
    const timer = window.setTimeout(() => {
      setStatusBanner(null);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [statusBanner, setStatusBanner]);

  useEffect(() => {
    let cancelled = false;
    void probeDeviceCapabilities().then((caps) => {
      if (!cancelled) setCapabilities(caps);
    });

    let unsubTelemetry: (() => void) | undefined;
    let unsubWifi: (() => void) | undefined;

    void subscribeRenderTelemetry((tel) => {
      if (!cancelled) setTelemetry(tel);
    }).then((fn) => {
      if (cancelled) fn();
      else unsubTelemetry = fn;
    });

    void subscribeWifiProjectReceived((payload) => {
      if (!cancelled) {
        setPendingWifiPush(payload);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unsubWifi = fn;
    });

    return () => {
      cancelled = true;
      unsubTelemetry?.();
      unsubWifi?.();
    };
  }, [setCapabilities, setTelemetry]);

  function acceptWifiPush() {
    if (!pendingWifiPush) return;
    const payload = pendingWifiPush;
    setPendingWifiPush(null);

    const currentActive = selectActiveProject(useStudioStore.getState());
    const raw =
      payload.codeMode === 'single-html'
        ? payload.singleHtml || ''
        : composeSplitToSingleHtml(payload.indexHtml || '', payload.styleCss || '', payload.scriptJs || '');
    const analyzed = extractAiResponseCode(raw);
    const nextMode = payload.codeMode === 'split-tabs' || payload.codeMode === 'single-html'
      ? payload.codeMode
      : analyzed.codeMode;

    importProject({
      ...currentActive,
      id: `proj-${crypto.randomUUID().slice(0, 8)}`,
      name: payload.name || 'Proyek Wi-Fi',
      updatedAt: Date.now(),
      aspectRatio: analyzed.suggestedAspectRatio ?? currentActive.aspectRatio,
      codeMode: nextMode,
      singleHtml: payload.singleHtml || analyzed.singleHtml,
      indexHtml: payload.indexHtml || analyzed.indexHtml,
      styleCss: payload.styleCss || analyzed.styleCss,
      scriptJs: payload.scriptJs || analyzed.scriptJs,
      variablesJson: payload.variablesJson || '{}',
      fps: payload.fps || 30,
      durationSec: payload.durationSec || 10,
      mediaAliases: [],
      beatMarkers: [],
      detectedLibraries: analyzed.detectedLibraries,
      sourceOrigin: 'wifi-push'
    });
  }

  // Keyboard shortcuts: Escape closes active AI sheet, Space (play/pause), Cmd/Ctrl+Z (undo), Cmd/Ctrl+Shift+Z (redo)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const ai = useAiStudioStore.getState();
      const aiModalOpen = ai.createModalOpen || ai.assistantOpen || ai.settingsOpen;
      if (aiModalOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (ai.settingsOpen) ai.closeSettings();
          else if (ai.assistantOpen) ai.closeAssistant();
          else if (ai.createModalOpen) ai.closeCreateModal();
        }
        return;
      }

      if (hasOpenDialog()) return;

      const target = e.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('.cm-editor'));

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (isEditingText) return;
        e.preventDefault();
        if (e.shiftKey) useStudioStore.getState().redo();
        else useStudioStore.getState().undo();
      } else if (e.code === 'Space' && !isEditingText) {
        e.preventDefault();
        const st = useStudioStore.getState();
        st.setPlaying(!st.isPlaying);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const showEditor = activeScreen === 'timeline';

  return (
    <div className="studio-shell">
      {bgmAlias?.uri && <audio key={bgmAlias.uri} ref={bgmAudioRef} src={bgmAlias.uri} preload="metadata" className="sr-only" />}
      <StudioHeader />

      {pendingWifiPush && (
        <div className="status-strip warn" role="alertdialog" aria-label="Konfirmasi Proyek Wi-Fi Masuk">
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Proyek masuk via Wi-Fi/ADB: &ldquo;{pendingWifiPush.name || 'Proyek Wi-Fi'}&rdquo;. Muat sekarang?
          </span>
          <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ minHeight: '36px', padding: '0 10px', fontSize: '12px' }}
              onClick={acceptWifiPush}
            >
              Terima &amp; Muat
            </button>
            <button
              type="button"
              className="btn"
              style={{ minHeight: '36px', padding: '0 10px', fontSize: '12px' }}
              onClick={() => setPendingWifiPush(null)}
            >
              Tolak
            </button>
          </div>
        </div>
      )}

      {statusBanner && (
        <div className={`status-strip ${statusBanner.kind}`} role="status">
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {statusBanner.text}
          </span>
          <button
            type="button"
            className="btn"
            style={{ minHeight: '36px', padding: '0 10px', fontSize: '12px', flexShrink: 0 }}
            onClick={() => setStatusBanner(null)}
          >
            Tutup
          </button>
        </div>
      )}

      <main className="studio-workspace">
        {showEditor && (
          <div className="editor-layout">
            <div className="editor-main-col">
              <CanvasStage />
              <NleTimeline />
            </div>
            <aside className="editor-desktop-aside" aria-label="Panel Edit dan Layer">
              <InspectorBody initialTab="element" />
            </aside>
          </div>
        )}

        <Suspense
          fallback={
            <div className="screen-scroll" aria-busy="true" style={{ padding: '24px', color: 'var(--on-surface-muted)' }}>
              Memuat panel...
            </div>
          }
        >
          {activeScreen === 'hub' && <ProjectHubScreen />}
          {activeScreen === 'code' && <AiCodeScreen />}
          {activeScreen === 'audio' && <AudioEngineScreen />}
          {activeScreen === 'presets' && <PresetsExportScreen />}
        </Suspense>
      </main>

      <nav className="mobile-bottom-nav" aria-label="Navigasi HyperDroid">
        {NAV_TABS.map((t) => {
          const active = t.isActive(activeScreen);
          return (
            <button
              key={t.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              className={`nav-tab-btn ${active ? 'active' : ''}`}
              onClick={() => setActiveScreen(t.id)}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <InspectorSheet />
      <PromptGeneratorModal />
      <WifiPushModal />
      <LintModal />
      <AiCreateModal />
      <AiAssistantSheet />
      <AiSettingsSheet />
    </div>
  );
};

export default App;
