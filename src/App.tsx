 import React, { Suspense, lazy, useEffect } from 'react';
import { selectActiveProject, useStudioStore } from './store/useStudioStore';
import {
  probeDeviceCapabilities,
  subscribeRenderTelemetry,
  subscribeWifiProjectReceived
} from './engine/nativeBridge';
import { extractAiResponseCode } from './engine/aiCodeNormalizer';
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
    isActive: (s: string) => s === 'timeline' || s === 'layers'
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

  const setActiveScreen = useStudioStore((s) => s.setActiveScreen);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);
  const setCapabilities = useStudioStore((s) => s.setCapabilities);
  const setTelemetry = useStudioStore((s) => s.setTelemetry);
  const importProject = useStudioStore((s) => s.importProject);

  // Auto-dismiss non-error status banners after 3.5s so preview stage stays uncluttered
  useEffect(() => {
    if (!statusBanner || statusBanner.kind === 'error') return;
    const timer = window.setTimeout(() => {
      setStatusBanner(null);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [statusBanner, setStatusBanner]);

  useEffect(() => {
    void probeDeviceCapabilities().then(setCapabilities);

    let unsubTelemetry: (() => void) | undefined;
    let unsubWifi: (() => void) | undefined;

    void subscribeRenderTelemetry((tel) => {
      setTelemetry(tel);
    }).then((fn) => {
      unsubTelemetry = fn;
    });

    void subscribeWifiProjectReceived((payload) => {
      const currentActive = selectActiveProject(useStudioStore.getState());
      const raw =
        payload.codeMode === 'single-html'
          ? payload.singleHtml || ''
          : `${payload.indexHtml || ''}\n${payload.styleCss || ''}\n${payload.scriptJs || ''}`;
      const analyzed = extractAiResponseCode(raw);
      importProject({
        ...currentActive,
        id: `proj-${crypto.randomUUID().slice(0, 8)}`,
        name: payload.name || 'Proyek Wi-Fi',
        updatedAt: Date.now(),
        aspectRatio: analyzed.suggestedAspectRatio ?? currentActive.aspectRatio,
        codeMode: payload.codeMode || analyzed.codeMode,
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
    }).then((fn) => {
      unsubWifi = fn;
    });

    return () => {
      unsubTelemetry?.();
      unsubWifi?.();
    };
  }, [importProject, setCapabilities, setTelemetry]);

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

  const showEditor = activeScreen === 'timeline' || activeScreen === 'layers';

  return (
    <div className="studio-shell">
      <StudioHeader />

      {statusBanner && (
        <div className={`status-strip ${statusBanner.kind}`} role="status">
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {statusBanner.text}
          </span>
          <button
            type="button"
            className="btn"
            style={{ minHeight: '28px', padding: '0 8px', fontSize: '11px', flexShrink: 0 }}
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
              <InspectorBody initialTab={activeScreen === 'layers' ? 'layers' : 'element'} />
            </aside>
          </div>
        )}

        <Suspense fallback={<div className="screen-scroll" aria-busy="true" />}>
          {activeScreen === 'hub' && <ProjectHubScreen />}
          {activeScreen === 'code' && <AiCodeScreen />}
          {activeScreen === 'audio' && <AudioEngineScreen />}
          {activeScreen === 'presets' && <PresetsExportScreen />}
        </Suspense>
      </main>

      <nav className="mobile-bottom-nav" role="tablist" aria-label="Navigasi HyperDroid">
        {NAV_TABS.map((t) => {
          const active = t.isActive(activeScreen);
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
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
