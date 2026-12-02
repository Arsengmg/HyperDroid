import React, { useMemo, useRef, useState } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { useAiStudioStore } from '../store/useAiStudioStore';
import { extractAiResponseCode } from '../engine/aiCodeNormalizer';
import { importProjectZip } from '../engine/zipImporter';
import { generateUniversalAiPrompt } from '../engine/promptGenerator';
import { REGISTRY_BLOCKS } from '../engine/blocksRegistry';
import { getPresetDimensions } from '../engine/preflightAudit';
import { lintHyperframesProject } from '../engine/hyperframesLinter';
import { isAndroidNative, startWifiPushServer, stopWifiPushServer } from '../engine/nativeBridge';
import { copyTextSafe, readClipboardSafe } from '../services/aiStudioService';
import {
  CheckCircleIcon,
  ChevronRightIcon,
  ClipboardIcon,
  CopyIcon,
  CpuIcon,
  PlayIcon,
  SettingsIcon,
  SparklesIcon,
  TrashIcon,
  WandIcon,
  WifiIcon,
  ZipIcon
} from './Icons';

function TemplateSchematicPreview({ blockId, category }: { blockId: string; category: string }) {
  if (blockId === 'blk-glsl-three') {
    return (
      <svg viewBox="0 0 248 128" className="starter-thumb-schematic" aria-hidden="true">
        <ellipse cx="124" cy="98" rx="46" ry="8" fill="none" stroke="#3c4a42" strokeWidth="1" />
        <ellipse cx="124" cy="62" rx="42" ry="42" fill="none" stroke="#86948a" strokeWidth="2.2" />
        <ellipse cx="124" cy="62" rx="34" ry="22" transform="rotate(-24 124 62)" fill="none" stroke="#4cd7f6" strokeWidth="1.8" />
        <ellipse cx="124" cy="62" rx="22" ry="30" transform="rotate(28 124 62)" fill="none" stroke="#bbcabf" strokeWidth="1.4" />
        <polygon points="124,44 139,55 134,74 114,74 109,55" fill="rgba(78,222,163,0.18)" stroke="#4edea3" strokeWidth="1.8" />
        <circle cx="124" cy="62" r="5" fill="#4edea3" />
      </svg>
    );
  }
  switch (category) {
    case 'Data':
      return (
        <svg viewBox="0 0 248 128" className="starter-thumb-schematic" aria-hidden="true">
          <line x1="56" y1="92" x2="196" y2="92" stroke="#3c4a42" strokeWidth="1" />
          <rect x="70" y="64" width="18" height="28" rx="2" fill="#242a32" stroke="#4cd7f6" strokeWidth="1.2" />
          <rect x="98" y="48" width="18" height="44" rx="2" fill="#242a32" stroke="#4edea3" strokeWidth="1.4" />
          <rect x="126" y="34" width="18" height="58" rx="2" fill="rgba(78,222,163,0.2)" stroke="#4edea3" strokeWidth="1.6" />
          <rect x="154" y="54" width="18" height="38" rx="2" fill="#242a32" stroke="#4cd7f6" strokeWidth="1.2" />
        </svg>
      );
    case 'Captions':
      return (
        <svg viewBox="0 0 248 128" className="starter-thumb-schematic" aria-hidden="true">
          <rect x="52" y="48" width="52" height="14" rx="3" fill="#242a32" />
          <rect x="110" y="48" width="56" height="14" rx="3" fill="rgba(78,222,163,0.22)" stroke="#4edea3" strokeWidth="1.3" />
          <rect x="74" y="70" width="98" height="14" rx="3" fill="#1a2027" stroke="#3c4a42" strokeWidth="1" />
        </svg>
      );
    case 'Shaders':
      return (
        <svg viewBox="0 0 248 128" className="starter-thumb-schematic" aria-hidden="true">
          <path d="M40 84 Q88 32 134 66 T214 48" fill="none" stroke="#4cd7f6" strokeWidth="2" />
          <path d="M40 94 Q92 48 140 78 T214 62" fill="none" stroke="#4edea3" strokeWidth="1.6" opacity="0.85" />
          <rect x="78" y="38" width="92" height="52" rx="4" fill="none" stroke="#3c4a42" strokeDasharray="3 3" />
        </svg>
      );
    case 'Overlay':
      return (
        <svg viewBox="0 0 248 128" className="starter-thumb-schematic" aria-hidden="true">
          <path d="M52 48 V36 H70 M196 48 V36 H178 M52 80 V92 H70 M196 80 V92 H178" fill="none" stroke="#4edea3" strokeWidth="2" />
          <rect x="92" y="54" width="64" height="20" rx="3" fill="rgba(76,215,246,0.12)" stroke="#4cd7f6" strokeWidth="1.2" />
        </svg>
      );
    case 'CSS':
      return (
        <svg viewBox="0 0 248 128" className="starter-thumb-schematic" aria-hidden="true">
          <rect x="96" y="36" width="56" height="56" rx="10" transform="rotate(15 124 64)" fill="none" stroke="#4edea3" strokeWidth="1.8" />
          <circle cx="124" cy="64" r="14" fill="rgba(76,215,246,0.18)" stroke="#4cd7f6" strokeWidth="1.5" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 248 128" className="starter-thumb-schematic" aria-hidden="true">
          <rect x="54" y="42" width="140" height="10" rx="2" fill="#dde3ed" opacity="0.22" />
          <rect x="54" y="58" width="108" height="16" rx="2" fill="rgba(78,222,163,0.28)" stroke="#4edea3" strokeWidth="1.2" />
          <line x1="54" y1="84" x2="128" y2="84" stroke="#4cd7f6" strokeWidth="2" />
        </svg>
      );
  }
}

export const ProjectHubScreen: React.FC = () => {
  const projects = useStudioStore((s) => s.projects);
  const activeProject = useStudioStore(selectActiveProject);
  const capabilities = useStudioStore((s) => s.capabilities);
  const wifiState = useStudioStore((s) => s.wifiState);

  const setActiveProject = useStudioStore((s) => s.setActiveProject);
  const setActiveScreen = useStudioStore((s) => s.setActiveScreen);
  const createFromTemplate = useStudioStore((s) => s.createFromTemplate);
  const createFromAiPaste = useStudioStore((s) => s.createFromAiPaste);
  const importProject = useStudioStore((s) => s.importProject);
  const deleteProject = useStudioStore((s) => s.deleteProject);
  const applyAutoFixContract = useStudioStore((s) => s.applyAutoFixContract);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);
  const setPromptModalOpen = useStudioStore((s) => s.setPromptModalOpen);
  const setWifiModalOpen = useStudioStore((s) => s.setWifiModalOpen);
  const setWifiState = useStudioStore((s) => s.setWifiState);

  const aiMode = useAiStudioStore((s) => s.settings.mode);
  const activeSkillsCount = useAiStudioStore((s) => s.skills.filter((sk) => sk.enabled).length);
  const openCreateModal = useAiStudioStore((s) => s.openCreateModal);
  const openSettings = useAiStudioStore((s) => s.openSettings);
  const clearProjectAiState = useAiStudioStore((s) => s.clearProjectAiState);

  const [manualOpen, setManualOpen] = useState(false);
  const [pasteName, setPasteName] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [importingZip, setImportingZip] = useState(false);
  const [wifiBusy, setWifiBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);

  const previewExtract = pasteText.trim() ? extractAiResponseCode(pasteText) : null;
  const lintFindings = useMemo(() => lintHyperframesProject(activeProject), [activeProject]);
  const errorFindings = lintFindings.filter((f) => f.severity === 'error');
  const hasAutoFix = lintFindings.some((f) => f.autoFixable);

  async function handleOneTapPaste() {
    setPasteError(null);
    try {
      const clipText = await readClipboardSafe();
      createFromAiPaste(clipText);
    } catch (err) {
      setManualOpen(true);
      setPasteError(err instanceof Error ? err.message : String(err));
    }
  }

  function handleApplyManualPaste() {
    setPasteError(null);
    if (!pasteText.trim()) {
      setPasteError('Tempel kode HTML, CSS, JS, atau balasan AI terlebih dahulu.');
      return;
    }
    createFromAiPaste(pasteText, pasteName);
    setPasteText('');
    setPasteName('');
    setManualOpen(false);
  }

  async function handleZipSelected(ev: React.ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setImportingZip(true);
    try {
      const imported = await importProjectZip(file);
      importProject(imported);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusBanner({ kind: 'error', text: `Gagal membuka ZIP: ${msg}` });
    } finally {
      setImportingZip(false);
    }
  }

  async function handleCopyQuickPrompt() {
    const prompt = generateUniversalAiPrompt(activeProject, {
      includeVariablesSchema: true,
      transparentAmvMode: activeProject.transparentOverlay,
      includeBeatMarkers: true
    });
    try {
      await copyTextSafe(prompt);
      setStatusBanner({ kind: 'pass', text: 'Prompt AI disalin ke clipboard.' });
    } catch (err) {
      setStatusBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err)
      });
    }
  }

  async function handleToggleWifiListener() {
    if (!isAndroidNative()) {
      setWifiModalOpen(true);
      return;
    }
    setWifiBusy(true);
    try {
      if (wifiState.running) {
        await stopWifiPushServer();
        setWifiState({ ...wifiState, running: false });
      } else {
        const next = await startWifiPushServer();
        setWifiState(next);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setWifiState({ ...wifiState, error: msg });
    } finally {
      setWifiBusy(false);
    }
  }

  const wifiEndpoint = wifiState.urls[0] || `http://127.0.0.1:${wifiState.port}`;

  return (
    <div className="screen-scroll thin-scroll">
      <div className="screen-container">
        {/* Top Mode Switcher: Tempel & Proyek | Editor Kode */}
        <div className="seg-switch" role="tablist" aria-label="Mode AI dan Kode">
          <button
            type="button"
            role="tab"
            aria-selected={true}
            className="seg-btn active"
            onClick={() => setActiveScreen('hub')}
          >
            Tempel &amp; Proyek
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="seg-btn"
            onClick={() => setActiveScreen('code')}
          >
            Editor Kode
          </button>
        </div>

        {/* Hybrid AI Studio Quick Card */}
        <section className="ai-hero-card" aria-label="Buat Video dengan AI">
          <div className="row-between">
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'var(--on-surface)' }}>
                  Hybrid AI Studio
                </h2>
                <span className={aiMode === 'gemini' ? 'ai-badge-yellow' : 'ai-badge-emerald'}>
                  {aiMode === 'gemini' ? 'Gemini API' : 'Tanpa Key'}
                </span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--on-surface-variant)' }}>
                Buat video baru dari ide teks dengan {activeSkillsCount} Skill aktif.
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="ai-btn-yellow"
              style={{ flex: 2, minWidth: '170px' }}
              onClick={openCreateModal}
            >
              <WandIcon size={16} />
              <span>Buat dengan AI</span>
            </button>
            <button
              type="button"
              className="ai-btn-surface"
              style={{ flex: 1, minHeight: '44px', minWidth: '120px' }}
              onClick={() => openSettings('connection')}
            >
              <SettingsIcon size={15} />
              <span>AI &amp; Skill</span>
            </button>
          </div>
        </section>

        {/* Langkah 1: Tempel Kode AI atau Pilih ZIP */}
        <section className="card" aria-label="Masukkan Kode AI atau File Proyek">
          <div>
            <h1 style={{ margin: 0, fontSize: '18px', fontWeight: 700 }}>Buat Video dari Kode AI</h1>
            <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--on-surface-variant)' }}>
              Tempel kode animasi dari ChatGPT, Gemini, atau Claude, atau buka paket proyek <code>.zip</code>.
            </p>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-cta"
              style={{ flex: 2, minWidth: '175px' }}
              onClick={handleOneTapPaste}
            >
              <ClipboardIcon />
              <span>Tempel Kode dari AI</span>
            </button>

            <button
              type="button"
              className="btn btn-cta"
              style={{ flex: 1, minWidth: '120px' }}
              disabled={importingZip}
              onClick={() => zipInputRef.current?.click()}
            >
              <ZipIcon />
              <span>{importingZip ? 'Membuka...' : 'Pilih .ZIP'}</span>
            </button>
            <input
              ref={zipInputRef}
              type="file"
              accept=".zip,.hfproj.zip"
              className="sr-only"
              aria-label="Pilih file proyek ZIP"
              onChange={handleZipSelected}
            />
          </div>

          <button
            type="button"
            className="btn"
            style={{ width: '100%' }}
            onClick={() => setManualOpen((v) => !v)}
            aria-expanded={manualOpen}
          >
            {manualOpen ? 'Tutup Kotak Tempel Manual' : 'Atau Ketik / Tempel Manual'}
          </button>

          {manualOpen && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '6px', borderTop: '1px solid var(--border-subtle)' }}>
              <input
                type="text"
                className="input"
                aria-label="Judul proyek"
                placeholder="Nama video (opsional)"
                value={pasteName}
                onChange={(e) => setPasteName(e.target.value)}
              />
              <textarea
                className="textarea"
                aria-label="Kode HTML CSS JS atau balasan AI"
                placeholder="Tempel seluruh balasan chat AI di sini..."
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
              />
              {previewExtract && (
                <div className="card-well" style={{ fontSize: '11px', color: 'var(--primary)' }}>
                  Terdeteksi: {previewExtract.summary}
                </div>
              )}
              {pasteError && (
                <div className="badge error" role="alert">
                  {pasteError}
                </div>
              )}
              <button
                type="button"
                className="btn btn-primary btn-cta"
                disabled={!pasteText.trim()}
                onClick={handleApplyManualPaste}
              >
                Proses &amp; Buka di Editor
              </button>
            </div>
          )}
        </section>

        {/* Langkah 2 & 3: Cek Otomatis & Buka di Editor */}
        <section className="card-low" aria-label="Status Proyek Aktif">
          <div className="row-between">
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '12px', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Proyek Aktif: {activeProject.name}
              </div>
              <div className="tabular" style={{ fontSize: '11px', color: 'var(--on-surface-variant)', marginTop: '2px' }}>
                {activeProject.aspectRatio} &bull; {activeProject.fps} FPS &bull; {activeProject.durationSec.toFixed(1)}s
              </div>
            </div>
            <span className={`badge ${errorFindings.length === 0 ? 'pass' : 'warn'}`}>
              <CheckCircleIcon size={13} />
              <span>{errorFindings.length === 0 ? 'Siap Editor' : `${errorFindings.length} Catatan`}</span>
            </span>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-cta"
              style={{ flex: 1 }}
              onClick={() => setActiveScreen('timeline')}
            >
              <PlayIcon size={14} />
              <span>Buka di Editor</span>
            </button>
            {hasAutoFix && (
              <button type="button" className="btn btn-cta" onClick={applyAutoFixContract}>
                Perbaiki Otomatis
              </button>
            )}
          </div>
        </section>

        {/* Template Siap Pakai */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div className="section-header">
            <h2 className="section-title">Template Siap Pakai</h2>
            <span className="badge tabular">{REGISTRY_BLOCKS.length}</span>
          </div>

          <div className="carousel-track no-scrollbar">
            {REGISTRY_BLOCKS.map((blk) => (
              <article key={blk.id} className="starter-card">
                <div className="starter-thumb">
                  <TemplateSchematicPreview blockId={blk.id} category={blk.category} />
                  <div className="row-between starter-thumb-fg">
                    <span className="badge cyan">{blk.category}</span>
                    <span className="badge tabular">{blk.projectTemplate.fps} FPS</span>
                  </div>
                  <div className="tabular starter-thumb-fg" style={{ fontSize: '10px', color: 'var(--primary)', fontWeight: 700 }}>
                    {blk.projectTemplate.durationSec}s &bull; {blk.projectTemplate.aspectRatio}
                  </div>
                </div>
                <div className="starter-body">
                  <div>
                    <h3 style={{ margin: 0, fontSize: '13px', fontWeight: 700 }}>{blk.name}</h3>
                    <p style={{ margin: '4px 0 0', fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                      {blk.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-cta"
                    style={{ width: '100%', marginTop: 'auto' }}
                    onClick={() => createFromTemplate(blk.id)}
                  >
                    Pakai Template
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Proyek Tersimpan */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div className="section-header">
            <h2 className="section-title">Proyek Tersimpan</h2>
            <span className="badge tabular">{projects.length}</span>
          </div>

          {projects.map((proj) => {
            const isActive = proj.id === activeProject.id;
            const dims = getPresetDimensions(proj.aspectRatio, '1080p');
            return (
              <div key={proj.id} className={`recent-row ${isActive ? 'active' : ''}`}>
                <div className="recent-thumb">{proj.aspectRatio}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <strong style={{ fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {proj.name}
                    </strong>
                    {isActive && <span className="badge pass">Aktif</span>}
                  </div>
                  <div className="tabular" style={{ fontSize: '11px', color: 'var(--on-surface-variant)', marginTop: '2px' }}>
                    {dims.width}x{dims.height} &bull; {proj.fps} FPS &bull; {proj.durationSec.toFixed(1)}s
                  </div>
                </div>
                {confirmDeleteId === proj.id ? (
                  <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-danger"
                      style={{ minHeight: '40px', padding: '0 10px', fontSize: '11px' }}
                      onClick={() => {
                        setConfirmDeleteId(null);
                        deleteProject(proj.id);
                        clearProjectAiState(proj.id);
                      }}
                    >
                      Yakin Hapus?
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ minHeight: '40px', padding: '0 8px', fontSize: '11px' }}
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Batal
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-icon btn-danger"
                    aria-label={`Hapus proyek ${proj.name}`}
                    onClick={() => setConfirmDeleteId(proj.id)}
                  >
                    <TrashIcon />
                  </button>
                )}
                <button
                  type="button"
                  className={`btn btn-icon ${isActive ? 'btn-primary' : ''}`}
                  aria-label={`Buka ${proj.name}`}
                  onClick={() => {
                    if (!isActive) setActiveProject(proj.id);
                    setActiveScreen('timeline');
                  }}
                >
                  <ChevronRightIcon />
                </button>
              </div>
            );
          })}
        </section>

        {/* Mode Teknis Tersembunyi Secara Default */}
        <details className="tech-disclosure">
          <summary>Mode Teknis (Wi-Fi Push, Prompt AI &amp; Info Encoder)</summary>
          <div className="tech-disclosure-body">
            {/* Generator Prompt AI */}
            <div className="card">
              <div className="row-between">
                <strong style={{ fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <SparklesIcon size={16} />
                  <span>Generator Prompt AI</span>
                </strong>
                <span className="badge cyan">AI Contract</span>
              </div>
              <p style={{ margin: 0, fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                Buat instruksi lengkap berisi rasio, FPS, durasi, dan alias file agar hasil kode AI langsung cocok.
              </p>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button type="button" className="btn" style={{ flex: 1 }} onClick={handleCopyQuickPrompt}>
                  <CopyIcon />
                  <span>Salin Prompt</span>
                </button>
                <button type="button" className="btn" onClick={() => setPromptModalOpen(true)}>
                  Atur Opsi
                </button>
              </div>
            </div>

            {/* Wi-Fi / ADB Direct Push */}
            <div className="card">
              <div className="row-between">
                <strong style={{ fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <WifiIcon size={16} />
                  <span>Wi-Fi / ADB Direct Push</span>
                </strong>
                <span className={`badge ${wifiState.running ? 'pass' : 'cyan'}`}>
                  {wifiState.running ? `AKTIF :${wifiState.port}` : `PORT ${wifiState.port}`}
                </span>
              </div>
              <div className="card-well tabular" style={{ fontSize: '11px', color: 'var(--tertiary)', overflowX: 'auto' }}>
                curl -X POST {wifiEndpoint}/push -d @project.json
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className={`btn ${wifiState.running ? 'btn-danger' : 'btn-cyan'}`}
                  style={{ flex: 1 }}
                  disabled={wifiBusy}
                  onClick={handleToggleWifiListener}
                >
                  {isAndroidNative()
                    ? wifiState.running
                      ? 'Matikan Penerima'
                      : 'Nyalakan Penerima'
                    : 'Buka Pengaturan Wi-Fi'}
                </button>
                <button type="button" className="btn" onClick={() => setWifiModalOpen(true)}>
                  Token &amp; cURL
                </button>
              </div>
            </div>

            {/* Info Hardware */}
            <div className="card-well row-between">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                <CpuIcon />
                <div className="tabular" style={{ fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                  {capabilities.selectedCodec} &bull; Max {capabilities.maxWidth}x{capabilities.maxHeight}
                </div>
              </div>
              <span className={`badge ${capabilities.isNative ? 'pass' : 'cyan'}`}>
                {capabilities.isNative ? 'APK Native' : 'Web Preview'}
              </span>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
};
