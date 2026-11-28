import React, { useRef, useState } from 'react';
import { Clipboard } from '@capacitor/clipboard';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { isAndroidNative, pickNativeMedia } from '../engine/nativeBridge';
import { formatBytes } from '../engine/preflightAudit';
import type { MediaKind } from '../types/project';

const KIND_DEFAULTS: Record<MediaKind, { label: string; accept: string; defaultAlias: string }> = {
  'audio-bgm': { label: 'BGM Audio Track', accept: 'audio/*', defaultAlias: './audio.mp3' },
  'audio-sfx': { label: 'SFX Audio Cue', accept: 'audio/*', defaultAlias: './sfx1.wav' },
  'video-bg': { label: 'Layer 0 Background Video (.mp4)', accept: 'video/*', defaultAlias: './bg1.mp4' },
  image: { label: 'Image / Sprite', accept: 'image/*', defaultAlias: './cover.png' },
  font: { label: 'Custom Font (.ttf/.woff2)', accept: '.ttf,.otf,.woff,.woff2', defaultAlias: './font.ttf' }
};

export const MediaAliasManager: React.FC = () => {
  const project = useStudioStore(selectActiveProject);
  const addMediaAlias = useStudioStore((s) => s.addMediaAlias);
  const updateMediaAlias = useStudioStore((s) => s.updateMediaAlias);
  const removeMediaAlias = useStudioStore((s) => s.removeMediaAlias);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);

  const [selectedKind, setSelectedKind] = useState<MediaKind>('audio-bgm');
  const [customAlias, setCustomAlias] = useState<string>('./audio.mp3');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  function handleKindChange(nextKind: MediaKind) {
    setSelectedKind(nextKind);
    setCustomAlias(KIND_DEFAULTS[nextKind].defaultAlias);
  }

  function normalizeAliasInput(raw: string, fallbackFileName: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return `./${fallbackFileName}`;
    return trimmed.startsWith('./') ? trimmed : `./${trimmed}`;
  }

  async function handleAttachClick() {
    if (isAndroidNative()) {
      try {
        const picked = await pickNativeMedia(selectedKind);
        if (!picked || picked.cancelled || !picked.uri) return;
        const alias = normalizeAliasInput(customAlias, picked.fileName || 'asset.bin');
        addMediaAlias({
          id: `media-${crypto.randomUUID().slice(0, 8)}`,
          alias,
          fileName: picked.fileName || alias.slice(2),
          kind: selectedKind,
          mimeType: picked.mimeType || 'application/octet-stream',
          sizeBytes: picked.sizeBytes || 0,
          durationSec: picked.durationSec,
          uri: picked.uri,
          startTimeSec: 0,
          volume: 1.0
        });
        setStatusBanner({ kind: 'pass', text: `Attached ${alias}` });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setStatusBanner({ kind: 'error', text: `Media attach failed: ${msg}` });
      }
      return;
    }
    fileInputRef.current?.click();
  }

  function handleWebFileSelected(ev: React.ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    const uri = URL.createObjectURL(file);
    const alias = normalizeAliasInput(customAlias, file.name);
    addMediaAlias({
      id: `media-${crypto.randomUUID().slice(0, 8)}`,
      alias,
      fileName: file.name,
      kind: selectedKind,
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      uri,
      startTimeSec: 0,
      volume: 1.0
    });
    setStatusBanner({ kind: 'pass', text: `Attached ${alias} (${file.name})` });
  }

  async function copyAlias(alias: string) {
    try {
      await Clipboard.write({ string: alias });
    } catch {
      await navigator.clipboard.writeText(alias).catch(() => {});
    }
    setStatusBanner({ kind: 'info', text: `Copied alias ${alias}` });
  }

  return (
    <div className="panel-scroll">
      <section className="card-box" aria-label="Attach Local Media Alias">
        <div className="row-between">
          <h2 className="panel-heading">Local Media Alias Manager</h2>
          <span className="badge">OFFLINE MAP</span>
        </div>
        <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
          Map local audio, MP4 background footage, images, or fonts to clean relative aliases such as{' '}
          <code>./audio.mp3</code> or <code>./bg1.mp4</code> so AI-generated code loads offline.
        </p>

        <div className="field-group">
          <label htmlFor="media-kind-select" className="field-label">
            Asset Role
          </label>
          <select
            id="media-kind-select"
            className="select"
            value={selectedKind}
            onChange={(e) => handleKindChange(e.target.value as MediaKind)}
          >
            {(Object.keys(KIND_DEFAULTS) as MediaKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_DEFAULTS[k].label}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="media-alias-input" className="field-label">
            Target Alias Path
          </label>
          <input
            id="media-alias-input"
            type="text"
            className="input"
            value={customAlias}
            onChange={(e) => setCustomAlias(e.target.value)}
            placeholder="./audio.mp3"
          />
        </div>

        <button type="button" className="btn btn-primary" onClick={handleAttachClick}>
          Select Local File
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept={KIND_DEFAULTS[selectedKind].accept}
          className="sr-only"
          aria-label="Choose local media file"
          onChange={handleWebFileSelected}
        />
      </section>

      <section className="card-box" aria-label="Attached Media Aliases">
        <div className="row-between">
          <h2 className="panel-heading">Mounted Aliases</h2>
          <span className="badge tabular">{project.mediaAliases.length}</span>
        </div>

        {project.mediaAliases.length === 0 ? (
          <div className="kv-cell">
            <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              No local media mounted yet. Attach an MP3/WAV for 48kHz audio mixing or an MP4 for Layer 0 AMV compositing.
            </div>
          </div>
        ) : (
          project.mediaAliases.map((m) => (
            <div key={m.id} className="card-box">
              <div className="row-between">
                <strong style={{ color: 'var(--accent)' }}>{m.alias}</strong>
                <span className="badge">{m.kind}</span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)' }} className="tabular">
                {m.fileName} | {formatBytes(m.sizeBytes)}
              </div>

              {(m.kind === 'audio-bgm' || m.kind === 'audio-sfx') && (
                <div className="kv-grid">
                  <div className="field-group">
                    <label htmlFor={`vol-${m.id}`} className="field-label">
                      Gain ({Math.round((m.volume ?? 1) * 100)}%)
                    </label>
                    <input
                      id={`vol-${m.id}`}
                      type="number"
                      className="input tabular"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={m.volume ?? 1}
                      onChange={(e) => updateMediaAlias(m.id, { volume: Number(e.target.value) })}
                    />
                  </div>
                  {m.kind === 'audio-sfx' && (
                    <div className="field-group">
                      <label htmlFor={`start-${m.id}`} className="field-label">
                        Offset (s)
                      </label>
                      <input
                        id={`start-${m.id}`}
                        type="number"
                        className="input tabular"
                        min={0}
                        max={project.durationSec}
                        step={0.05}
                        value={m.startTimeSec ?? 0}
                        onChange={(e) => updateMediaAlias(m.id, { startTimeSec: Number(e.target.value) })}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="row-between">
                <button type="button" className="btn" onClick={() => copyAlias(m.alias)}>
                  Copy Alias
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => removeMediaAlias(m.id)}
                >
                  Unmount
                </button>
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
};
