import React, { useEffect, useMemo, useRef, useState } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { formatSmpteTimecode } from '../engine/hyperSandbox';
import { getActiveSourceHtml, parseCompositionClips } from '../engine/hyperframesContract';
import { computeAudioWaveformPeaks } from '../engine/audioWaveform';
import { resumePreviewAudioContext } from '../engine/audioMeterBridge';
import {
  FlagIcon,
  PauseIcon,
  PlayIcon,
  ScissorsIcon,
  StepBackIcon,
  StepForwardIcon
} from './Icons';

export const NleTimeline: React.FC = () => {
  const project = useStudioStore(selectActiveProject);
  const currentTimeSec = useStudioStore((s) => s.currentTimeSec);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const pxPerSec = useStudioStore((s) => s.timelineZoomPxPerSec);
  const selectedClipId = useStudioStore((s) => s.selectedClipId);
  const snapToGrid = useStudioStore((s) => s.snapToGrid);

  const setCurrentTimeSec = useStudioStore((s) => s.setCurrentTimeSec);
  const stepFrame = useStudioStore((s) => s.stepFrame);
  const setPlaying = useStudioStore((s) => s.setPlaying);
  const setSelectedClipId = useStudioStore((s) => s.setSelectedClipId);
  const updateClipTiming = useStudioStore((s) => s.updateClipTiming);
  const splitClipAtPlayhead = useStudioStore((s) => s.splitClipAtPlayhead);
  const addBeatMarkerAtCurrentTime = useStudioStore((s) => s.addBeatMarkerAtCurrentTime);
  const removeBeatMarker = useStudioStore((s) => s.removeBeatMarker);
  const setInspectorSheetOpen = useStudioStore((s) => s.setInspectorSheetOpen);

  const [waveforms, setWaveforms] = useState<Record<string, number[]>>({});
  const requestedWaveformsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const audioAliases = useMemo(
    () => project.mediaAliases.filter((m) => m.kind === 'audio-bgm' || m.kind === 'audio-sfx'),
    [project.mediaAliases]
  );
  const videoAliases = useMemo(
    () => project.mediaAliases.filter((m) => m.kind === 'video-bg'),
    [project.mediaAliases]
  );

  useEffect(() => {
    for (const audio of audioAliases) {
      if (!audio.uri) continue;
      const reqKey = `${audio.id}|${audio.uri}`;
      if (requestedWaveformsRef.current.has(reqKey)) continue;
      requestedWaveformsRef.current.add(reqKey);
      void computeAudioWaveformPeaks(audio.uri, 72)
        .then((peaks) => {
          if (peaks.length === 0) {
            requestedWaveformsRef.current.delete(reqKey);
            return;
          }
          if (!mountedRef.current) return;
          setWaveforms((prev) => ({ ...prev, [audio.id]: peaks }));
        })
        .catch((err) => {
          requestedWaveformsRef.current.delete(reqKey);
          console.warn('[HyperDroid Waveform] compute peaks failed:', err);
        });
    }
  }, [audioAliases]);

  const parsedComp = useMemo(
    () => parseCompositionClips(getActiveSourceHtml(project), project.durationSec, project.fps),
    [project]
  );

  const trackGroups = useMemo(() => {
    const map = new Map<number, typeof parsedComp.clips>();
    for (const c of parsedComp.clips) {
      const list = map.get(c.trackIndex) || [];
      list.push(c);
      map.set(c.trackIndex, list);
    }
    if (map.size === 0) map.set(0, []);
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [parsedComp.clips]);

  const timelineWidthPx = Math.max(320, Math.ceil(project.durationSec * pxPerSec));
  const playheadLeftPx = Math.round(currentTimeSec * pxPerSec);

  const rulerTicks = useMemo(() => {
    const stepSec = project.durationSec > 600
      ? 30
      : project.durationSec > 180
        ? 10
        : pxPerSec < 45
          ? 2
          : 1;
    const items: number[] = [];
    for (let s = 0; s <= Math.ceil(project.durationSec); s += stepSec) {
      items.push(s);
    }
    return items;
  }, [project.durationSec, pxPerSec]);

  function quantizeSec(sec: number): number {
    if (!Number.isFinite(sec) || sec < 0) return 0;
    if (!snapToGrid) return Math.round(sec * 100) / 100;
    const safeFps = Number.isFinite(project.fps) && project.fps > 0 ? project.fps : 30;
    const step = 1 / safeFps;
    for (const bm of project.beatMarkers) {
      if (Math.abs(bm.timeSec - sec) <= 0.08) return bm.timeSec;
    }
    return Math.round(sec / step) * step;
  }

  function scrubFromPointer(clientX: number, trackEl: HTMLElement) {
    const rect = trackEl.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left);
    const safePxPerSec = Number.isFinite(pxPerSec) && pxPerSec > 0 ? pxPerSec : 60;
    const safeDur = Number.isFinite(project.durationSec) && project.durationSec > 0 ? project.durationSec : 0;
    const rawSec = Math.max(0, Math.min(safeDur, x / safePxPerSec));
    setPlaying(false);
    setCurrentTimeSec(quantizeSec(rawSec));
  }

  function handleRulerPointerDown(ev: React.PointerEvent<HTMLDivElement>) {
    const el = ev.currentTarget;
    el.setPointerCapture(ev.pointerId);
    scrubFromPointer(ev.clientX, el);

    const onMove = (moveEv: PointerEvent) => scrubFromPointer(moveEv.clientX, el);
    const onUp = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  }

  function handleRulerKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const safeFps = Number.isFinite(project.fps) && project.fps > 0 ? project.fps : 30;
    const step = e.shiftKey ? 1 : 1 / safeFps;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setPlaying(false);
      setCurrentTimeSec(Math.max(0, currentTimeSec - step));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setPlaying(false);
      setCurrentTimeSec(Math.min(project.durationSec, currentTimeSec + step));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setPlaying(false);
      setCurrentTimeSec(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setPlaying(false);
      setCurrentTimeSec(project.durationSec);
    }
  }

  function startClipDrag(
    ev: React.PointerEvent<HTMLDivElement>,
    clip: { id: string; startSec: number; durationSec: number; trackIndex: number },
    mode: 'move' | 'trim-left' | 'trim-right'
  ) {
    ev.stopPropagation();
    setSelectedClipId(clip.id);
    (window as unknown as { __hyperSelectElementId?: (id: string | null) => void }).__hyperSelectElementId?.(clip.id);

    const safePxPerSec = Math.max(1, pxPerSec);
    const startX = ev.clientX;
    const origStart = clip.startSec;
    const origDur = clip.durationSec;
    let latestStart = origStart;
    let latestDur = origDur;
    let moved = false;

    const onMove = (moveEv: PointerEvent) => {
      const dxSec = (moveEv.clientX - startX) / safePxPerSec;
      if (Math.abs(moveEv.clientX - startX) >= 2) moved = true;
      if (mode === 'move') {
        const nextStart = Math.max(0, Math.min(project.durationSec - 0.2, origStart + dxSec));
        latestStart = Math.round(quantizeSec(nextStart) * 100) / 100;
        latestDur = origDur;
      } else if (mode === 'trim-left') {
        const clampedDelta = Math.max(-origStart, Math.min(origDur - 0.2, dxSec));
        latestStart = Math.round((origStart + clampedDelta) * 20) / 20;
        latestDur = Math.round((origDur - clampedDelta) * 20) / 20;
      } else {
        latestStart = origStart;
        latestDur = Math.round(Math.max(0.2, origDur + dxSec) * 20) / 20;
      }
      updateClipTiming(clip.id, latestStart, latestDur, clip.trackIndex, { recordHistory: false, reload: false });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (moved) {
        updateClipTiming(clip.id, latestStart, latestDur, clip.trackIndex, { recordHistory: true, reload: true });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  return (
    <section className="timeline-dock" aria-label="Timeline Video">

      {/* Transport & Timecode 1 Baris Rapi */}
      <div className="nle-transport">
        <div className="timecode-pill">
          <span className="timecode-now">{formatSmpteTimecode(currentTimeSec, project.fps)}</span>
          <span className="timecode-total">/ {formatSmpteTimecode(project.durationSec, project.fps)}</span>
        </div>

        <div className="transport-group">
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => stepFrame(-1)}
            aria-label="Mundur 1 frame"
            title="-1 Frame"
          >
            <StepBackIcon />
          </button>

          <button
            type="button"
            className="play-fab"
            onClick={() => {
              resumePreviewAudioContext();
              setPlaying(!isPlaying);
            }}
            aria-label={isPlaying ? 'Jeda video' : 'Putar video'}
          >
            {isPlaying ? <PauseIcon size={17} /> : <PlayIcon size={17} />}
          </button>

          <button
            type="button"
            className="btn btn-icon"
            onClick={() => stepFrame(1)}
            aria-label="Maju 1 frame"
            title="+1 Frame"
          >
            <StepForwardIcon />
          </button>
        </div>

        <div className="transport-group">
          <button
            type="button"
            className="btn btn-icon"
            disabled={!selectedClipId}
            onClick={() => selectedClipId && splitClipAtPlayhead(selectedClipId)}
            aria-label="Potong klip terpilih di garis putar"
            title="Potong Klip (Split)"
          >
            <ScissorsIcon />
          </button>

          <button
            type="button"
            className="btn btn-icon"
            onClick={() => addBeatMarkerAtCurrentTime()}
            aria-label="Tandai titik beat"
            title="Tandai Beat"
          >
            <FlagIcon />
          </button>
        </div>
      </div>

      {/* Multi-Track Lanes */}
      <div className="nle-tracks-viewport thin-scroll">
        <div className="nle-tracks-canvas" style={{ width: `${timelineWidthPx + 56}px` }}>
          <div className="nle-ruler-row">
            <div className="nle-lane-label" style={{ height: '26px' }}>
              WAKTU
            </div>
            <div
              className="nle-ruler"
              style={{ width: `${timelineWidthPx}px` }}
              onPointerDown={handleRulerPointerDown}
              onKeyDown={handleRulerKeyDown}
              role="slider"
              aria-label="Geser waktu timeline"
              aria-valuemin={0}
              aria-valuemax={project.durationSec}
              aria-valuenow={Number(currentTimeSec.toFixed(2))}
              tabIndex={0}
            >
              {rulerTicks.map((s) => (
                <div key={s} className="nle-ruler-tick" style={{ left: `${s * pxPerSec}px` }}>
                  {s}s
                </div>
              ))}
              {project.beatMarkers.map((bm) => (
                <button
                  key={bm.id}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (e.shiftKey) removeBeatMarker(bm.id);
                    else {
                      setPlaying(false);
                      setCurrentTimeSec(bm.timeSec);
                    }
                  }}
                  title={`${bm.label} (${bm.timeSec.toFixed(2)}s) — Shift+klik untuk hapus`}
                  style={{
                    position: 'absolute',
                    left: `${bm.timeSec * pxPerSec}px`,
                    top: '1px',
                    minHeight: '24px',
                    minWidth: '24px',
                    padding: '0 6px',
                    borderRadius: '4px',
                    border: '1px solid var(--warn)',
                    background: 'var(--surface-high)',
                    color: 'var(--warn)',
                    fontSize: '10px',
                    fontFamily: 'var(--font-mono)'
                  }}
                >
                  {bm.label}
                </button>
              ))}
            </div>
          </div>

          <div className="nle-playhead" style={{ left: `${56 + playheadLeftPx}px` }}>
            <div className="nle-playhead-head" />
          </div>

          {trackGroups.map(([trackIdx, clips]) => (
            <div key={`track-${trackIdx}`} className="nle-lane">
              <div className="nle-lane-label">V{trackIdx + 1}</div>
              <div className="nle-lane-track" style={{ width: `${timelineWidthPx}px` }}>
                {clips.length === 0 ? (
                  <span style={{ marginLeft: '10px', fontSize: '11px', color: 'var(--outline)' }}>
                    Animasi kode otomatis tersinkron dengan waktu video
                  </span>
                ) : (
                  clips.map((clip) => {
                    const leftPx = clip.startSec * pxPerSec;
                    const widthPx = Math.max(32, clip.durationSec * pxPerSec);
                    const isSelected = selectedClipId === clip.id;
                    return (
                      <div
                        key={clip.id}
                        className={`nle-clip kind-${clip.trackKind} ${isSelected ? 'selected' : ''}`}
                        style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                        tabIndex={0}
                        role="button"
                        aria-label={`Klip ${clip.label}, mulai ${clip.startSec.toFixed(1)}s, durasi ${clip.durationSec.toFixed(1)}s`}
                        onPointerDown={(ev) => startClipDrag(ev, clip, 'move')}
                        onKeyDown={(e) => {
                          const step = e.shiftKey ? 0.5 : 0.1;
                          if (e.key === 'ArrowLeft') {
                            e.preventDefault();
                            updateClipTiming(clip.id, Math.max(0, Math.round((clip.startSec - step) * 100) / 100), clip.durationSec, clip.trackIndex);
                          } else if (e.key === 'ArrowRight') {
                            e.preventDefault();
                            updateClipTiming(clip.id, Math.min(project.durationSec - 0.2, Math.round((clip.startSec + step) * 100) / 100), clip.durationSec, clip.trackIndex);
                          } else if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedClipId(clip.id);
                            setInspectorSheetOpen(true);
                          }
                        }}
                        onDoubleClick={() => setInspectorSheetOpen(true)}
                      >
                        <div
                          className="nle-trim-handle left"
                          onPointerDown={(ev) => startClipDrag(ev, clip, 'trim-left')}
                        />
                        <span className="nle-kf-diamond" aria-hidden="true" />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                          {clip.label} ({clip.durationSec.toFixed(1)}s)
                        </span>
                        <div
                          className="nle-trim-handle right"
                          onPointerDown={(ev) => startClipDrag(ev, clip, 'trim-right')}
                        />
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ))}

          {videoAliases.map((vid) => (
            <div key={vid.id} className="nle-lane">
              <div className="nle-lane-label">LATAR</div>
              <div className="nle-lane-track" style={{ width: `${timelineWidthPx}px` }}>
                <div
                  className="nle-clip"
                  style={{
                    left: '0px',
                    width: `${Math.max(40, project.durationSec * pxPerSec)}px`,
                    borderColor: 'var(--tertiary)',
                    cursor: 'default'
                  }}
                >
                  <span>{vid.fileName}</span>
                </div>
              </div>
            </div>
          ))}

          {audioAliases.map((aud) => {
            const start = aud.kind === 'audio-sfx' ? aud.startTimeSec ?? 0 : 0;
            const span = aud.durationSec
              ? Math.min(project.durationSec - start, aud.durationSec)
              : project.durationSec - start;
            const peaks = waveforms[aud.id] || [];
            return (
              <div key={aud.id} className="nle-lane">
                <div className="nle-lane-label">{aud.kind === 'audio-bgm' ? 'MUSIK' : 'SFX'}</div>
                <div className="nle-lane-track" style={{ width: `${timelineWidthPx}px` }}>
                  <div
                    className="nle-clip kind-audio"
                    style={{
                      left: `${start * pxPerSec}px`,
                      width: `${Math.max(36, span * pxPerSec)}px`,
                      cursor: 'default'
                    }}
                  >
                    {peaks.length > 0 && (
                      <div className="waveform-bars" aria-hidden="true">
                        {peaks.map((amp, idx) => (
                          <div
                            key={idx}
                            className="waveform-bar"
                            style={{ height: `${Math.round(amp * 100)}%` }}
                          />
                        ))}
                      </div>
                    )}
                    <span style={{ position: 'relative', zIndex: 2 }}>{aud.fileName}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
