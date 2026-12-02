import React, { useEffect, useRef, useState } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { useAiStudioStore } from '../store/useAiStudioStore';
import { GeminiApiError, generateWithFallbackQueue } from '../services/geminiClient';
import {
  buildHyperDroidPrompt,
  copyTextSafe,
  readClipboardSafe
} from '../services/aiStudioService';
import type { AspectRatioId } from '../types/project';
import { useAiViewportHeight } from './useAiViewportHeight';
import { useDialogA11y } from './useDialogA11y';
import {
  ClipboardIcon,
  CloseIcon,
  CopyIcon,
  SettingsIcon,
  SparklesIcon,
  WandIcon
} from './Icons';

const QUICK_IDEAS: Array<{ label: string; name: string; prompt: string }> = [
  {
    label: 'Promo Produk',
    name: 'Promo Produk AI',
    prompt:
      'Buatkan video promo produk kopi susu kekinian dengan harga coret Rp35.000 jadi Rp18.000, badge DISKON 48%, headline tebal kontras tinggi, dan CTA Pesan Sekarang yang menonjol.'
  },
  {
    label: 'Quote Kinetik',
    name: 'Quote Kinetik AI',
    prompt:
      'Buatkan video quote tipografi kinetik berlatar obsidian gelap, kata demi kata muncul ritmis dan tajam dengan aksen garis kuning neon tipis serta transisi antar babak mulus.'
  },
  {
    label: 'Intro Channel',
    name: 'Intro Channel AI',
    prompt:
      'Buatkan intro channel kreatif modern dengan bentuk geometris animasi halus, teks nama channel utama di tengah layar, sub-judul singkat, dan flare cahaya tipis.'
  },
  {
    label: 'Fakta Menarik',
    name: 'Fakta Menarik AI',
    prompt:
      'Buatkan video infografis 3 fakta singkat yang mudah dibaca, lengkap dengan angka counter berjalan, progress bar animasi mulus, dan transisi antar poin yang bersih.'
  }
];

const ASPECT_PILLS: AspectRatioId[] = ['9:16', '16:9', '1:1'];
const DURATION_PILLS = [15, 30, 60];

export const AiCreateModal: React.FC = () => {
  const open = useAiStudioStore((s) => s.createModalOpen);
  if (!open) return null;
  return <AiCreateModalContent />;
};

const AiCreateModalContent: React.FC = () => {
  useAiViewportHeight(true);

  const settings = useAiStudioStore((s) => s.settings);
  const skills = useAiStudioStore((s) => s.skills);
  const isGenerating = useAiStudioStore((s) => s.isGenerating);
  const statusMessage = useAiStudioStore((s) => s.statusMessage);
  const activeModelName = useAiStudioStore((s) => s.activeModelName);
  const lastError = useAiStudioStore((s) => s.lastError);

  const closeCreateModal = useAiStudioStore((s) => s.closeCreateModal);
  const openSettings = useAiStudioStore((s) => s.openSettings);
  const setMode = useAiStudioStore((s) => s.setMode);
  const setGenerationState = useAiStudioStore((s) => s.setGenerationState);
  const applyAiResultToNewProject = useAiStudioStore((s) => s.applyAiResultToNewProject);
  const refreshDailyUsage = useAiStudioStore((s) => s.refreshDailyUsage);

  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);

  const [ideaText, setIdeaText] = useState('');
  const [projectTitle, setProjectTitle] = useState('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatioId>(() => {
    const active = selectActiveProject(useStudioStore.getState());
    return active?.aspectRatio === '21:9' ? '16:9' : active?.aspectRatio || '9:16';
  });
  const [durationSec, setDurationSec] = useState<number>(15);
  const [manualPasteOpen, setManualPasteOpen] = useState(false);
  const [manualPasteCode, setManualPasteCode] = useState('');
  const [bridgeCopied, setBridgeCopied] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const manualPasteRef = useRef<HTMLTextAreaElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y(true, sheetRef, handleClose);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      useAiStudioStore.getState().setGenerationState({
        isGenerating: false,
        statusMessage: null,
        activeModelName: null
      });
    };
  }, []);

  useEffect(() => {
    if (manualPasteOpen && manualPasteRef.current) {
      manualPasteRef.current.focus();
      manualPasteRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [manualPasteOpen]);

  const activeSkillsCount = skills.filter((s) => s.enabled).length;

  function handleClose() {
    abortRef.current?.abort();
    abortRef.current = null;
    setGenerationState({ isGenerating: false, statusMessage: null, activeModelName: null });
    closeCreateModal();
  }

  function buildPromptBundle() {
    return buildHyperDroidPrompt({
      intent: 'create',
      userRequest: ideaText.trim(),
      aspectRatio,
      durationSec,
      fps: 30,
      skills
    });
  }

  async function handleGenerateGemini() {
    if (!ideaText.trim()) {
      setGenerationState({ lastError: { message: 'Tulis ide video Anda terlebih dahulu (atau pilih chip ide cepat).' } });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const { systemInstruction, userPrompt } = buildPromptBundle();
    setGenerationState({
      isGenerating: true,
      lastError: null,
      statusMessage: `Menghubungi ${settings.modelQueue[0] || 'Gemini'}...`,
      activeModelName: settings.modelQueue[0] || 'Gemini'
    });

    try {
      const res = await generateWithFallbackQueue({
        apiKey: settings.apiKey,
        modelQueue: settings.modelQueue,
        systemInstruction,
        userPrompt,
        signal: controller.signal,
        onStatus: (msg, modelId) => {
          if (controller.signal.aborted) return;
          setGenerationState({ statusMessage: msg, activeModelName: modelId });
        }
      });

      if (controller.signal.aborted) return;

      refreshDailyUsage();
      const title = projectTitle.trim() || `Video AI (${aspectRatio})`;
      const applied = applyAiResultToNewProject(res.text, {
        name: title,
        aspectRatio,
        durationSec,
        label: title
      });

      if (!applied.ok) {
        setGenerationState({
          isGenerating: false,
          statusMessage: null,
          activeModelName: null,
          lastError: { message: applied.error }
        });
        return;
      }

      setGenerationState({ isGenerating: false, statusMessage: null, activeModelName: null, lastError: null });
      closeCreateModal();
      setStatusBanner({
        kind: 'pass',
        text: `Berhasil dibuat dengan ${res.modelUsed} (${aspectRatio}, ${durationSec}s).`
      });
    } catch (err) {
      if (controller.signal.aborted || (err instanceof GeminiApiError && err.code === 'CANCELLED')) {
        setGenerationState({ isGenerating: false, statusMessage: null, activeModelName: null });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      const suggestBridge = err instanceof GeminiApiError ? err.suggestBridge : false;
      setGenerationState({
        isGenerating: false,
        statusMessage: null,
        activeModelName: null,
        lastError: { message, suggestBridge }
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        useAiStudioStore.getState().setGenerationState({
          isGenerating: false,
          statusMessage: null,
          activeModelName: null
        });
      }
    }
  }

  async function handleCopyBridgePrompt() {
    if (!ideaText.trim()) {
      setGenerationState({ lastError: { message: 'Isi ide video terlebih dahulu sebelum menyalin prompt AI.' } });
      return;
    }
    setGenerationState({ lastError: null });
    try {
      const { fullBridgePrompt } = buildPromptBundle();
      await copyTextSafe(fullBridgePrompt);
      setBridgeCopied(true);
      setStatusBanner({
        kind: 'pass',
        text: 'Prompt AI siap pakai disalin. Tempel di ChatGPT/Claude/Gemini lalu salin kodenya.'
      });
    } catch (err) {
      setGenerationState({
        lastError: { message: err instanceof Error ? err.message : String(err) }
      });
    }
  }

  async function handleSwitchToBridgeAndCopy() {
    setMode('bridge');
    setGenerationState({ lastError: null });
    if (ideaText.trim()) {
      await handleCopyBridgePrompt();
    }
  }

  async function handlePasteBridgeResult() {
    setGenerationState({ lastError: null });
    try {
      const clipText = await readClipboardSafe();
      const title = projectTitle.trim() || `Video AI (${aspectRatio})`;
      const applied = applyAiResultToNewProject(clipText, {
        name: title,
        aspectRatio,
        durationSec,
        label: title
      });
      if (!applied.ok) {
        setManualPasteCode(clipText);
        setManualPasteOpen(true);
        setGenerationState({ lastError: { message: applied.error } });
        return;
      }
      closeCreateModal();
    } catch (err) {
      setManualPasteOpen(true);
      setGenerationState({
        lastError: { message: err instanceof Error ? err.message : String(err) }
      });
    }
  }

  function handleApplyManualPaste() {
    const title = projectTitle.trim() || `Video AI (${aspectRatio})`;
    const applied = applyAiResultToNewProject(manualPasteCode, {
      name: title,
      aspectRatio,
      durationSec,
      label: title
    });
    if (!applied.ok) {
      setGenerationState({ lastError: { message: applied.error } });
      return;
    }
    setManualPasteCode('');
    setManualPasteOpen(false);
    closeCreateModal();
  }

  return (
    <div className="ai-modal-backdrop" role="presentation" onClick={handleClose}>
      <div
        ref={sheetRef}
        className="ai-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Buat Video dengan AI"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ai-sheet-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            <span style={{ color: 'var(--primary)', display: 'inline-flex', flexShrink: 0 }}>
              <WandIcon size={18} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: 'var(--on-surface)' }}>Buat dengan AI</h2>
              <div style={{ fontSize: '11px', color: 'var(--on-surface-variant)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {settings.mode === 'gemini' ? 'Mode Gemini API (BYOK)' : 'Mode Tanpa Key (Prompt Bridge)'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            <button
              type="button"
              className="ai-btn-surface"
              style={{ minHeight: '36px', padding: '0 10px' }}
              onClick={() => openSettings('connection')}
              aria-label="Buka Pengaturan AI dan Skill"
            >
              <SettingsIcon size={15} />
              <span>Atur AI</span>
            </button>
            <button
              type="button"
              className="btn btn-icon"
              style={{ width: '36px', height: '36px', minWidth: '36px', minHeight: '36px' }}
              onClick={handleClose}
              aria-label="Tutup Buat dengan AI"
            >
              <CloseIcon size={15} />
            </button>
          </div>
        </div>

        <div className="ai-sheet-body thin-scroll">
          {/* Mode Switch */}
          <div className="ai-mode-switch" role="tablist" aria-label="Pilih Mode AI">
            <button
              type="button"
              role="tab"
              aria-selected={settings.mode === 'gemini'}
              className={`ai-mode-btn ${settings.mode === 'gemini' ? 'active' : ''}`}
              disabled={isGenerating}
              onClick={() => setMode('gemini')}
            >
              Gemini API
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={settings.mode === 'bridge'}
              className={`ai-mode-btn ${settings.mode === 'bridge' ? 'active' : ''}`}
              disabled={isGenerating}
              onClick={() => setMode('bridge')}
            >
              Tanpa Key (Gratis)
            </button>
          </div>

          {/* Quick Ide Chips */}
          <div className="field-group">
            <span className="field-label">Ide Cepat</span>
            <div className="ai-chip-row">
              {QUICK_IDEAS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  className="ai-chip"
                  disabled={isGenerating}
                  onClick={() => {
                    setIdeaText(chip.prompt);
                    if (!projectTitle.trim()) setProjectTitle(chip.name);
                  }}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          {/* Prompt Idea Input */}
          <div className="field-group">
            <label htmlFor="ai-create-idea" className="field-label">
              Ceritakan Video yang Diinginkan
            </label>
            <textarea
              id="ai-create-idea"
              className="textarea"
              rows={3}
              style={{ minHeight: '86px', fontFamily: 'var(--font-sans)', fontSize: '13px' }}
              placeholder="Contoh: Video promo parfum malam elegan dengan teks emas besar, harga promo, dan partikel bercahaya..."
              value={ideaText}
              disabled={isGenerating}
              onChange={(e) => setIdeaText(e.target.value)}
            />
          </div>

          <div className="field-group">
            <label htmlFor="ai-create-title" className="field-label">
              Nama Proyek (Opsional)
            </label>
            <input
              id="ai-create-title"
              type="text"
              className="input"
              placeholder="Mis. Reels Promo Akhir Pekan"
              value={projectTitle}
              disabled={isGenerating}
              onChange={(e) => setProjectTitle(e.target.value)}
            />
          </div>

          {/* Rasio & Durasi */}
          <div className="ai-grid-2">
            <div className="field-group">
              <span className="field-label">Rasio Layar</span>
              <div className="ai-pill-group">
                {ASPECT_PILLS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`ai-pill tabular ${aspectRatio === r ? 'active' : ''}`}
                    disabled={isGenerating}
                    onClick={() => setAspectRatio(r)}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="field-group">
              <span className="field-label">Durasi</span>
              <div className="ai-pill-group">
                {DURATION_PILLS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`ai-pill tabular ${durationSec === d ? 'active' : ''}`}
                    disabled={isGenerating}
                    onClick={() => setDurationSec(d)}
                  >
                    {d}s
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Active Skills Indicator */}
          <div className="row-between ai-surface-well">
            <div>
              <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--on-surface)' }}>Skill Gaya &amp; Engine</div>
              <div style={{ fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                Otomatis disuntikkan ke instruksi AI
              </div>
            </div>
            <button
              type="button"
              className="ai-badge-yellow"
              onClick={() => openSettings('skills')}
            >
              <SparklesIcon size={13} />
              <span>{activeSkillsCount} Skill Aktif</span>
            </button>
          </div>

          {/* Loading Shimmer Status */}
          {isGenerating && (
            <div className="ai-status-loading" role="status">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)' }}>
                  {activeModelName || 'Gemini'} sedang menulis kode...
                </div>
                <div style={{ fontSize: '11px', color: 'var(--on-surface-variant)', marginTop: '2px' }}>
                  {statusMessage || 'Menyiapkan animasi 100vw x 100vh sinkron timeline'}
                </div>
              </div>
              <button
                type="button"
                className="ai-btn-rose"
                onClick={() => abortRef.current?.abort()}
              >
                Batalkan
              </button>
            </div>
          )}

          {/* Honest Error Box */}
          {lastError && (
            <div className="ai-error-box" role="alert">
              <div>{lastError.message}</div>
              {lastError.suggestBridge && settings.mode === 'gemini' && (
                <button
                  type="button"
                  className="ai-btn-yellow"
                  style={{ width: '100%', minHeight: '38px', fontSize: '12px' }}
                  onClick={() => void handleSwitchToBridgeAndCopy()}
                >
                  Pindah ke Mode Tanpa Key &amp; Salin Prompt
                </button>
              )}
            </div>
          )}

          {/* Manual Paste Box for Bridge */}
          {settings.mode === 'bridge' && manualPasteOpen && (
            <div className="ai-card" style={{ gap: '8px' }}>
              <label htmlFor="ai-bridge-manual" className="field-label">
                Tempel Balasan HTML dari Chat AI
              </label>
              <textarea
                ref={manualPasteRef}
                id="ai-bridge-manual"
                className="textarea"
                rows={4}
                placeholder="Tempel balasan kode HTML (```html ... ```) di sini..."
                value={manualPasteCode}
                onChange={(e) => setManualPasteCode(e.target.value)}
              />
              <button
                type="button"
                className="ai-btn-yellow"
                disabled={!manualPasteCode.trim()}
                onClick={handleApplyManualPaste}
              >
                Terapkan &amp; Buka Editor
              </button>
            </div>
          )}
        </div>

        <div className="ai-sheet-footer">
          {settings.mode === 'gemini' ? (
            <button
              type="button"
              className="ai-btn-yellow"
              style={{ width: '100%' }}
              disabled={isGenerating}
              onClick={() => void handleGenerateGemini()}
            >
              <SparklesIcon size={16} />
              <span>{isGenerating ? 'Sedang Membuat Video...' : 'Generate dengan Gemini'}</span>
            </button>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="ai-btn-yellow"
                  style={{ flex: 1 }}
                  onClick={() => void handleCopyBridgePrompt()}
                >
                  <CopyIcon size={15} />
                  <span>{bridgeCopied ? 'Salin Lagi Prompt' : 'Salin Prompt AI'}</span>
                </button>
                <button
                  type="button"
                  className="ai-btn-surface"
                  style={{ flex: 1, minHeight: '44px' }}
                  onClick={() => void handlePasteBridgeResult()}
                >
                  <ClipboardIcon size={15} />
                  <span>Tempel Hasil</span>
                </button>
              </div>
              {!manualPasteOpen && (
                <button
                  type="button"
                  className="ai-btn-surface"
                  style={{ width: '100%', minHeight: '34px', fontSize: '11px' }}
                  onClick={() => setManualPasteOpen(true)}
                >
                  Atau Tempel Kode Manual
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
