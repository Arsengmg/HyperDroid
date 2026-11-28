import React from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import {
  ClipboardIcon,
  ExportIcon,
  HyperDroidLogoIcon,
  RedoIcon,
  UndoIcon
} from './Icons';

export const StudioHeader: React.FC = () => {
  const project = useStudioStore(selectActiveProject);
  const activeScreen = useStudioStore((s) => s.activeScreen);
  const canUndo = useStudioStore((s) => s.historyPast.length > 0);
  const canRedo = useStudioStore((s) => s.historyFuture.length > 0);
  const telemetry = useStudioStore((s) => s.telemetry);

  const setActiveScreen = useStudioStore((s) => s.setActiveScreen);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);

  const inHubOrCode = activeScreen === 'hub' || activeScreen === 'code';
  const isRendering =
    telemetry.stage === 'PREPARING' ||
    telemetry.stage === 'RENDERING_FRAMES' ||
    telemetry.stage === 'MIXING_AUDIO' ||
    telemetry.stage === 'STITCHING_MP4' ||
    telemetry.stage === 'SAVING_GALLERY';

  return (
    <header className="studio-header">
      <button
        type="button"
        className="brand-switcher"
        onClick={() => setActiveScreen(inHubOrCode ? 'timeline' : 'hub')}
        aria-label={inHubOrCode ? 'Kembali ke Editor' : 'Buka Proyek & Tempel Kode AI'}
        title={inHubOrCode ? 'Kembali ke Editor' : 'Buka Proyek & Tempel Kode AI'}
      >
        <HyperDroidLogoIcon size={28} />
        <div className="brand-meta">
          <div className="brand-title-row">
            <span className="brand-title">HyperDroid</span>
            <span
              className="badge tabular-sans"
              style={{ fontSize: '10px', padding: '1px 6px', fontWeight: 700 }}
            >
              {project.fps} FPS
            </span>
          </div>
          <span className="brand-sub tabular-sans">
            {project.name} &bull; {project.aspectRatio}
          </span>
        </div>
      </button>

      <div className="header-actions">
        <div className="header-undo-cluster">
          <button
            type="button"
            className="btn btn-icon"
            onClick={undo}
            disabled={!canUndo}
            aria-label="Undo"
            title="Undo"
          >
            <UndoIcon />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            onClick={redo}
            disabled={!canRedo}
            aria-label="Redo"
            title="Redo"
          >
            <RedoIcon />
          </button>
        </div>

        <button
          type="button"
          className={`btn ${inHubOrCode ? 'btn-active' : ''}`}
          onClick={() => setActiveScreen(inHubOrCode ? 'timeline' : 'hub')}
          aria-pressed={inHubOrCode}
          style={{ padding: '0 10px' }}
        >
          <ClipboardIcon size={15} />
          <span>Tempel AI</span>
        </button>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setActiveScreen('presets')}
          aria-label="Buka Export Video"
          style={{ padding: '0 11px' }}
        >
          <ExportIcon />
          <span>{isRendering ? 'Progres' : 'Export'}</span>
        </button>
      </div>
    </header>
  );
};
