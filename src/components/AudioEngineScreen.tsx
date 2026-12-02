import React, { useEffect, useMemo, useRef, useState } from 'react';
import { selectActiveProject, useStudioStore, type BeatGridDivision } from '../store/useStudioStore';
import { isAndroidNative, pickNativeMedia } from '../engine/nativeBridge';
import { formatBytes } from '../engine/preflightAudit';
import { computeAudioWaveformPeaks } from '../engine/audioWaveform';
import { readStereoMeterDb, resumePreviewAudioContext } from '../engine/audioMeterBridge';
import { formatSmpteTimecode } from '../engine/hyperSandbox';
import { copyTextSafe } from '../services/aiStudioService';
import type { MediaKind } from '../types/project';
import { CopyIcon, FlagIcon, MuteIcon, PauseIcon, PlayIcon, PlusIcon, TrashIcon, VolumeIcon } from './Icons';

const KIND_OPTIONS: Array<{ kind: MediaKind; shortLabel: string; accept: string; defaultAlias: string }> = [
  { kind: 'audio-bgm', shortLabel: 'Musik Latar (MP3/WAV)', accept: 'audio/*', defaultAlias: './audio.mp3' },
  { kind: 'audio-sfx', shortLabel: 'Efek Suara (SFX)', accept: 'audio/*', defaultAlias: './sfx1.wav' },
  { kind: 'video-bg', shortLabel: 'Video Latar (MP4)', accept: 'video/*', defaultAlias: './bg1.mp4' },
  { kind: 'image', shortLabel: 'Gambar / Logo', accept: 'image/*', defaultAlias: './cover.png' }
];

const DIVISIONS: BeatGridDivision[] = ['1/4', '1/8', '1/16'];

function dbToPercent(db: number): number {
  return Math.max(0, Math.min(100, ((db + 60) / 63) * 100));
}

// Isolated so the 60fps meter poll re-renders only these two bars, not the whole Audio screen.
const StereoVuMeter: React.FC = () => {
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const masterGainDb = useStudioStore((s) => s.masterGainDb);
  const masterMuted = useStudioStore((s) => s.masterMuted);
  const monoSum = useStudioStore((s) => s.monoSum);
  const [meter, setMeter] = useState({ leftDb: -60, rightDb: -60 });

  useEffect(() => {
    if (!isPlaying || masterMuted) {
      setMeter({ leftDb: -60, rightDb: -60 });
      return;
    }
    let rafId = 0;
    const poll = () => {
      setMeter(readStereoMeterDb(true, masterMuted, masterGainDb));
      rafId = requestAnimationFrame(poll);
    };
    rafId = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, masterMuted, masterGainDb]);

  const rightDb = monoSum ? meter.leftDb : meter.rightDb;
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span className="tabular" style={{ width: '14px', fontSize: '11px', color: 'var(--outline)' }}>L</span>
        <div className="vu-meter-track" role="meter" aria-label="Level audio kiri" aria-valuemin={-60} aria-valuemax={3} aria-valuenow={Math.round(meter.leftDb)}>
          <div className="vu-meter-fill" style={{ width: `${dbToPercent(meter.leftDb)}%` }} />
        </div>
        <span className="tabular" style={{ width: '48px', textAlign: 'right', fontSize: '11px', color: 'var(--primary)' }}>
          {meter.leftDb.toFixed(1)} dB
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span className="tabular" style={{ width: '14px', fontSize: '11px', color: 'var(--outline)' }}>R</span>
        <div className="vu-meter-track" role="meter" aria-label="Level audio kanan" aria-valuemin={-60} aria-valuemax={3} aria-valuenow={Math.round(rightDb)}>
          <div className="vu-meter-fill" style={{ width: `${dbToPercent(rightDb)}%` }} />
        </div>
        <span className="tabular" style={{ width: '48px', textAlign: 'right', fontSize: '11px', color: 'var(--primary)' }}>
          {rightDb.toFixed(1)} dB
        </span>
      </div>
    </>
  );
};

export const AudioEngineScreen: React.FC = () => {
  const project = useStudioStore(selectActiveProject);
  const currentTimeSec = useStudioStore((s) => s.currentTimeSec);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const masterGainDb = useStudioStore((s) => s.masterGainDb);
  const masterMuted = useStudioStore((s) => s.masterMuted);
  const monoSum = useStudioStore((s) => s.monoSum);
  const tapBpm = useStudioStore((s) => s.tapBpm);
  const beatGridDivision = useStudioStore((s) => s.beatGridDivision);

  const setPlaying = useStudioStore((s) => s.setPlaying);
  const setMasterGainDb = useStudioStore((s) => s.setMasterGainDb);
  const toggleMasterMuted = useStudioStore((s) => s.toggleMasterMuted);
  const toggleMonoSum = useStudioStore((s) => s.toggleMonoSum);
  const setTapBpm = useStudioStore((s) => s.setTapBpm);
  const setBeatGridDivision = useStudioStore((s) => s.setBeatGridDivision);
  const generateQuantizedBeatMarkers = useStudioStore((s) => s.generateQuantizedBeatMarkers);
  const clearBeatMarkers = useStudioStore((s) => s.clearBeatMarkers);
  const addMediaAlias = useStudioStore((s) => s.addMediaAlias);
  const updateMediaAlias = useStudioStore((s) => s.updateMediaAlias);
  const removeMediaAlias = useStudioStore((s) => s.removeMediaAlias);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);

  const [waveforms, setWaveforms] = useState<Record<string, number[]>>({});
  const requestedWaveformsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const [selectedKind, setSelectedKind] = useState<MediaKind>('audio-bgm');
  const [customAlias, setCustomAlias] = useState('./audio.mp3');
  const [tapTimestamps, setTapTimestamps] = useState<number[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const audioTracks = useMemo(
    () => project.mediaAliases.filter((m) => m.kind === 'audio-bgm' || m.kind === 'audio-sfx'),
    [project.mediaAliases]
  );
  const visualAliases = useMemo(
    () => project.mediaAliases.filter((m) => m.kind === 'video-bg' || m.kind === 'image'),
    [project.mediaAliases]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    for (const track of audioTracks) {
      if (!track.uri) continue;
      const reqKey = `${track.id}|${track.uri}`;
      if (requestedWaveformsRef.current.has(reqKey)) continue;
      requestedWaveformsRef.current.add(reqKey);
      void computeAudioWaveformPeaks(track.uri, 56)
        .then((peaks) => {
          if (peaks.length === 0) {
            requestedWaveformsRef.current.delete(reqKey);
            return;
          }
          if (!mountedRef.current) return;
          setWaveforms((prev) => ({ ...prev, [track.id]: peaks }));
        })
        .catch((err) => {
          requestedWaveformsRef.current.delete(reqKey);
          console.warn('[HyperDroid Waveform] compute peaks failed:', err);
        });
    }
  }, [audioTracks]);

  function handleKindChange(nextKind: MediaKind) {
    setSelectedKind(nextKind);
    const meta = KIND_OPTIONS.find((k) => k.kind === nextKind);
    if (meta) setCustomAlias(meta.defaultAlias);
  }

  function normalizeAlias(raw: string, fallback: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return `./${fallback}`;
    return trimmed.startsWith('./') ? trimmed : `./${trimmed}`;
  }

  async function handleAttachClick() {
    if (isAndroidNative()) {
      try {
        const picked = await pickNativeMedia(selectedKind);
        if (!picked || picked.cancelled || !picked.uri) return;
        const alias = normalizeAlias(customAlias, picked.fileName || 'asset.bin');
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
          volume: 1.0,
          muted: false,
          solo: false
        });
        setStatusBanner({
          kind: 'pass',
          text: `${selectedKind.startsWith('audio') ? 'Audio' : 'Media'} terpasang: ${picked.fileName || alias}`
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setStatusBanner({ kind: 'error', text: `Gagal memasang media: ${msg}` });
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
    const alias = normalizeAlias(customAlias, file.name);
    addMediaAlias({
      id: `media-${crypto.randomUUID().slice(0, 8)}`,
      alias,
      fileName: file.name,
      kind: selectedKind,
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      uri,
      startTimeSec: 0,
      volume: 1.0,
      muted: false,
      solo: false
    });
    setStatusBanner({ kind: 'pass', text: `Terpasang: ${file.name}` });
  }

  async function handleCopyAliasMap() {
    const lines = project.mediaAliases.map((m) => `${m.alias} (${m.kind}: ${m.fileName})`);
    const text = lines.length > 0 ? lines.join('\n') : 'Belum ada file media yang terpasang.';
    try {
      await copyTextSafe(text);
      setStatusBanner({ kind: 'info', text: 'Daftar path media disalin.' });
    } catch (err) {
      setStatusBanner({ kind: 'error', text: `Gagal menyalin: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  function handleTapTempo() {
    const now = performance.now();
    const recent = tapTimestamps.filter((t) => now - t < 2400);
    const next = [...recent, now].slice(-6);
    setTapTimestamps(next);
    if (next.length >= 2) {
      let sum = 0;
      for (let i = 1; i < next.length; i += 1) {
        sum += next[i] - next[i - 1];
      }
      const avgMs = sum / (next.length - 1);
      if (avgMs > 150) {
        setTapBpm(Math.round(60000 / avgMs));
      }
    }
  }

  const totalSamples = Math.round(project.durationSec * 48000);
  const stepSec = (60 / Math.max(40, tapBpm)) * (beatGridDivision === '1/16' ? 0.25 : beatGridDivision === '1/8' ? 0.5 : 1);
  const nextDownbeatSec = Math.min(project.durationSec, Math.ceil((currentTimeSec + 0.001) / stepSec) * stepSec);
  const selectedKindMeta = KIND_OPTIONS.find((k) => k.kind === selectedKind) ?? KIND_OPTIONS[0];

  return (
    <div className="screen-scroll thin-scroll">
      <div className="screen-container">
        {/* Header Audio Awam-Friendly */}
        <section className="hub-title-row" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '20px', fontWeight: 700 }}>Audio &amp; Musik</h1>
            <p style={{ margin: '3px 0 0', fontSize: '12px', color: 'var(--on-surface-variant)' }}>
              Kualitas Audio: Jernih (AAC 256kbps) &bull;{' '}
              <span className="tabular">{formatSmpteTimecode(currentTimeSec, project.fps)}</span>
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              className={`btn ${isPlaying ? 'btn-active' : 'btn-primary'}`}
              style={{ minHeight: '40px', padding: '0 12px' }}
              onClick={() => {
                resumePreviewAudioContext();
                setPlaying(!isPlaying);
              }}
              aria-label={isPlaying ? 'Jeda preview audio' : 'Putar preview audio'}
            >
              {isPlaying ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
              <span>{isPlaying ? 'Jeda' : 'Putar'}</span>
            </button>
            <span className="badge pass tabular">{audioTracks.length} Audio</span>
          </div>
        </section>

        {/* 1. Pasang Audio / Media */}
        <section className="card" aria-label="Pasang File Audio atau Video">
          <div className="field-group">
            <label htmlFor="media-attach-kind" className="field-label">Jenis Media</label>
            <select
              id="media-attach-kind"
              className="select"
              value={selectedKind}
              onChange={(e) => handleKindChange(e.target.value as MediaKind)}
            >
              {KIND_OPTIONS.map((opt) => (
                <option key={opt.kind} value={opt.kind}>{opt.shortLabel}</option>
              ))}
            </select>
          </div>

          <button type="button" className="btn btn-primary btn-cta" onClick={handleAttachClick}>
            <PlusIcon />
            <span>{selectedKind === 'audio-bgm' || selectedKind === 'audio-sfx' ? 'Pilih MP3 / WAV' : `Pilih ${selectedKindMeta.shortLabel}`}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={selectedKindMeta.accept}
            className="sr-only"
            aria-label="Pilih file audio atau video lokal"
            onChange={handleWebFileSelected}
          />
        </section>

        {/* 2. Daftar File Audio Terpasang */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }} aria-label="File Audio Terpasang">
          <div className="section-header">
            <h2 className="section-title">File Audio Terpasang</h2>
            <span className="badge tabular">{audioTracks.length}</span>
          </div>

          {audioTracks.length === 0 ? (
            <div className="card-low">
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--on-surface-variant)' }}>
                Belum ada musik atau efek suara terpasang. Ketuk tombol Pilih MP3 / WAV di atas untuk menambahkan audio.
              </p>
            </div>
          ) : (
            audioTracks.map((trk, idx) => {
              const peaks = waveforms[trk.id] || [];
              return (
                <div key={trk.id} className="card">
                  <div className="row-between">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '10px', color: 'var(--primary)', fontWeight: 700 }}>
                        {trk.kind === 'audio-bgm' ? `Musik Utama #${idx + 1}` : `Efek Suara #${idx + 1}`}
                      </div>
                      <div style={{ fontSize: '13px', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {trk.fileName}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                      <button
                        type="button"
                        className={`btn btn-icon ${trk.muted ? 'btn-danger' : ''}`}
                        aria-label={`Bisukan ${trk.fileName}`}
                        aria-pressed={Boolean(trk.muted)}
                        onClick={() => updateMediaAlias(trk.id, { muted: !trk.muted })}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        className={`btn btn-icon ${trk.solo ? 'btn-active' : ''}`}
                        aria-label={`Solo ${trk.fileName}`}
                        aria-pressed={Boolean(trk.solo)}
                        onClick={() => updateMediaAlias(trk.id, { solo: !trk.solo })}
                      >
                        S
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon btn-danger"
                        aria-label={`Hapus ${trk.fileName}`}
                        onClick={() => removeMediaAlias(trk.id)}
                      >
                        <TrashIcon />
                      </button>
                    </div>
                  </div>

                  {peaks.length > 0 && (
                    <div className="card-well" style={{ height: '42px', position: 'relative' }}>
                      <div className="waveform-bars" aria-hidden="true">
                        {peaks.map((amp, i) => (
                          <div key={i} className="waveform-bar" style={{ height: `${Math.round(amp * 100)}%` }} />
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="kv-grid-2">
                    <div className="field-group">
                      <label htmlFor={`audio-vol-${trk.id}`} className="field-label">
                        Volume ({Math.round((trk.volume ?? 1) * 100)}%)
                      </label>
                      <input
                        id={`audio-vol-${trk.id}`}
                        type="number"
                        className="input tabular"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={trk.volume ?? 1}
                        onChange={(e) => updateMediaAlias(trk.id, { volume: Number(e.target.value) })}
                      />
                    </div>
                    {trk.kind === 'audio-sfx' ? (
                      <div className="field-group">
                        <label htmlFor={`audio-start-${trk.id}`} className="field-label">
                          Muncul di Detik ke-
                        </label>
                        <input
                          id={`audio-start-${trk.id}`}
                          type="number"
                          className="input tabular"
                          min={0}
                          max={project.durationSec}
                          step={0.05}
                          value={trk.startTimeSec ?? 0}
                          onChange={(e) => updateMediaAlias(trk.id, { startTimeSec: Number(e.target.value) })}
                        />
                      </div>
                    ) : (
                      <div className="card-well">
                        <div className="field-label">Ukuran File</div>
                        <div className="tabular" style={{ fontSize: '12px', marginTop: '4px' }}>
                          {formatBytes(trk.sizeBytes)}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </section>

        {/* 2b. Video Latar & Gambar Terpasang */}
        {visualAliases.length > 0 && (
          <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }} aria-label="Video dan Gambar Terpasang">
            <div className="section-header">
              <h2 className="section-title">Video Latar &amp; Gambar Terpasang</h2>
              <span className="badge cyan tabular">{visualAliases.length}</span>
            </div>
            {visualAliases.map((vis) => (
              <div key={vis.id} className="card row-between" style={{ gap: '10px' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '10px', color: 'var(--tertiary)', fontWeight: 700 }}>
                    {vis.kind === 'video-bg' ? 'Video Latar' : 'Gambar / Logo'} &bull;{' '}
                    <span className="mono">{vis.alias}</span>
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {vis.fileName}
                  </div>
                  <div className="tabular" style={{ fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                    {formatBytes(vis.sizeBytes)}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-icon btn-danger"
                  aria-label={`Hapus ${vis.fileName}`}
                  onClick={() => removeMediaAlias(vis.id)}
                >
                  <TrashIcon />
                </button>
              </div>
            ))}
          </section>
        )}

        {/* 3. Auto-Sync Beat */}
        <section className="card" aria-label="Auto-Sync Beat Timeline">
          <div className="row-between">
            <h2 className="section-title">Auto-Sync Beat</h2>
            <span className="badge pass tabular">{project.beatMarkers.length} Titik Beat</span>
          </div>

          <div className="kv-grid-2">
            <div className="card-well" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
              <span className="field-label">Ketuk Irama (BPM)</span>
              <div className="tabular" style={{ fontSize: '22px', fontWeight: 700, color: 'var(--primary)' }}>
                {tapBpm} <span style={{ fontSize: '11px', fontWeight: 600 }}>BPM</span>
              </div>
              <div style={{ display: 'flex', gap: '4px', width: '100%' }}>
                <button
                  type="button"
                  className="btn tabular"
                  style={{ flex: 1, minHeight: '36px', padding: 0 }}
                  aria-label="Kurangi BPM"
                  onClick={() => setTapBpm(tapBpm - 1)}
                >
                  -
                </button>
                <button
                  type="button"
                  className="btn btn-active"
                  style={{ flex: 2, minHeight: '36px', padding: '0 6px' }}
                  onClick={handleTapTempo}
                >
                  KETUK
                </button>
                <button
                  type="button"
                  className="btn tabular"
                  style={{ flex: 1, minHeight: '36px', padding: 0 }}
                  aria-label="Tambah BPM"
                  onClick={() => setTapBpm(tapBpm + 1)}
                >
                  +
                </button>
              </div>
            </div>

            <div className="card-well" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '6px' }}>
              <span className="field-label">Jarak Ketukan</span>
              <div style={{ display: 'flex', gap: '4px' }}>
                {DIVISIONS.map((div) => (
                  <button
                    key={div}
                    type="button"
                    className={`btn tabular ${beatGridDivision === div ? 'btn-active' : ''}`}
                    style={{ flex: 1, minHeight: '34px', padding: '0 4px', fontSize: '11px' }}
                    onClick={() => setBeatGridDivision(div)}
                  >
                    {div}
                  </button>
                ))}
              </div>
              <div className="tabular" style={{ fontSize: '11px', color: 'var(--tertiary)' }}>
                Berikutnya: {formatSmpteTimecode(nextDownbeatSec, project.fps)}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-cta"
              style={{ flex: 1, minWidth: '180px' }}
              onClick={() => generateQuantizedBeatMarkers(tapBpm, beatGridDivision)}
            >
              <FlagIcon />
              <span>Auto-Sync Beat</span>
            </button>
            {project.beatMarkers.length > 0 && (
              <button type="button" className="btn btn-cta btn-danger" onClick={clearBeatMarkers}>
                Hapus Beat
              </button>
            )}
          </div>
        </section>

        {/* 4. Detail Audio (Mixer, VU Meter, Buffer & Alias) Tersembunyi Secara Default */}
        <details className="tech-disclosure">
          <summary>Detail Audio (Mixer, Level L/R &amp; Alias File)</summary>
          <div className="tech-disclosure-body">
            <div className="card-well" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div className="row-between">
                <span className="field-label">Format Master</span>
                <span className="tabular" style={{ fontSize: '11px', color: 'var(--tertiary)' }}>
                  PCM 48kHz &rarr; AAC 256k ({totalSamples.toLocaleString()} SMP)
                </span>
              </div>

              <StereoVuMeter />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'nowrap' }}>
              <button
                type="button"
                className={`btn btn-icon ${masterMuted ? 'btn-danger' : ''}`}
                onClick={toggleMasterMuted}
                aria-label={masterMuted ? 'Bunyikan master audio' : 'Bisukan master audio'}
                aria-pressed={masterMuted}
              >
                {masterMuted ? <MuteIcon /> : <VolumeIcon />}
              </button>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row-between" style={{ marginBottom: '2px' }}>
                  <label htmlFor="master-gain-range" className="field-label">Master Gain</label>
                  <span className="tabular" style={{ fontSize: '11px', fontWeight: 700, color: 'var(--primary)' }}>
                    {masterGainDb > 0 ? `+${masterGainDb.toFixed(1)}` : masterGainDb.toFixed(1)} dB
                  </span>
                </div>
                <input
                  id="master-gain-range"
                  type="range"
                  style={{ width: '100%' }}
                  min={-24}
                  max={6}
                  step={0.5}
                  value={masterGainDb}
                  onChange={(e) => setMasterGainDb(Number(e.target.value))}
                />
              </div>

              <button
                type="button"
                className={`btn ${monoSum ? 'btn-cyan' : ''}`}
                onClick={toggleMonoSum}
                aria-pressed={monoSum}
              >
                {monoSum ? 'MONO' : 'STEREO'}
              </button>
            </div>

            <div className="field-group">
              <label htmlFor="media-attach-alias" className="field-label">Nama Alias Kode (untuk kode AI)</label>
              <input
                id="media-attach-alias"
                type="text"
                className="input mono"
                value={customAlias}
                onChange={(e) => setCustomAlias(e.target.value)}
                placeholder="./audio.mp3"
              />
            </div>

            {project.mediaAliases.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {project.mediaAliases.map((m) => (
                  <div key={m.id} className="card-well row-between" style={{ gap: '8px' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="mono" style={{ fontSize: '11px', color: 'var(--primary)' }}>{m.alias}</div>
                      <div style={{ fontSize: '11px', color: 'var(--on-surface-variant)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {m.fileName} ({formatBytes(m.sizeBytes)})
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-icon btn-danger"
                      aria-label={`Hapus alias ${m.alias}`}
                      onClick={() => removeMediaAlias(m.id)}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button type="button" className="btn" onClick={handleCopyAliasMap}>
              <CopyIcon />
              <span>Salin Daftar Alias ke Prompt AI</span>
            </button>
          </div>
        </details>
      </div>
    </div>
  );
};
