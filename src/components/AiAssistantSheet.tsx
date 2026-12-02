import React, { useCallback, useEffect, useRef, useState } from 'react';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { useAiStudioStore } from '../store/useAiStudioStore';
import { composeSplitToSingleHtml } from '../engine/aiCodeNormalizer';
import { GeminiApiError, generateWithFallbackQueue } from '../services/geminiClient';
import {
  buildHyperDroidPrompt,
  copyTextSafe,
  readClipboardSafe
} from '../services/aiStudioService';
import { useAiViewportHeight } from './useAiViewportHeight';
import { useDialogA11y } from './useDialogA11y';
import {
  ClipboardIcon,
  CloseIcon,
  CopyIcon,
  SendIcon,
  SettingsIcon,
  SparklesIcon,
  UndoIcon
} from './Icons';

const QUICK_REVISIONS = [
  'Bikin teks lebih besar',
  'Ubah warna lebih kontras',
  'Tambah animasi lebih hidup',
  'Tambah suara beat'
];

export const AiAssistantSheet: React.FC = () => {
  const open = useAiStudioStore((s) => s.assistantOpen);
  if (!open) return null;
  return <AiAssistantSheetContent />;
};

const AiAssistantSheetContent: React.FC = () => {
  useAiViewportHeight(true);

  const settings = useAiStudioStore((s) => s.settings);
  const skills = useAiStudioStore((s) => s.skills);
  const undoStackByProject = useAiStudioStore((s) => s.undoStackByProject);
  const chatHistoryByProject = useAiStudioStore((s) => s.chatHistoryByProject);
  const isGenerating = useAiStudioStore((s) => s.isGenerating);
  const statusMessage = useAiStudioStore((s) => s.statusMessage);
  const activeModelName = useAiStudioStore((s) => s.activeModelName);
  const lastError = useAiStudioStore((s) => s.lastError);
  const pendingAutoFix = useAiStudioStore((s) => s.pendingAutoFix);

  const closeAssistant = useAiStudioStore((s) => s.closeAssistant);
  const openSettings = useAiStudioStore((s) => s.openSettings);
  const setMode = useAiStudioStore((s) => s.setMode);
  const setGenerationState = useAiStudioStore((s) => s.setGenerationState);
  const setPendingAutoFix = useAiStudioStore((s) => s.setPendingAutoFix);
  const appendChatMessage = useAiStudioStore((s) => s.appendChatMessage);
  const applyAiResultToActiveProject = useAiStudioStore((s) => s.applyAiResultToActiveProject);
  const consumeAutoFixAttempt = useAiStudioStore((s) => s.consumeAutoFixAttempt);
  const undoLastAiChange = useAiStudioStore((s) => s.undoLastAiChange);
  const refreshDailyUsage = useAiStudioStore((s) => s.refreshDailyUsage);

  const project = useStudioStore(selectActiveProject);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);

  const [promptInput, setPromptInput] = useState('');
  const [manualPasteOpen, setManualPasteOpen] = useState(false);
  const [manualPasteCode, setManualPasteCode] = useState('');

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

  // Abort in-flight AI revision if the active project changes while sheet is open
  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setGenerationState({ isGenerating: false, statusMessage: null, activeModelName: null, lastError: null });
    setManualPasteOpen(false);
  }, [project.id, setGenerationState]);

  useEffect(() => {
    if (manualPasteOpen && manualPasteRef.current) {
      manualPasteRef.current.focus();
      manualPasteRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [manualPasteOpen]);

  const runGeminiRevision = useCallback(
    async (
      intent: 'revise' | 'autofix',
      requestText: string,
      errorInfo?: { message: string; line: number }
    ) => {
      const storeProject = selectActiveProject(useStudioStore.getState());
      const storeAi = useAiStudioStore.getState();
      const targetProjectId = storeProject.id;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const labelText =
        intent === 'autofix'
          ? `Auto-Fix: ${(errorInfo?.message || 'Error').slice(0, 32)}`
          : requestText.slice(0, 36);

      storeAi.appendChatMessage(targetProjectId, {
        role: 'user',
        text:
          intent === 'autofix'
            ? `Perbaiki error: ${errorInfo?.message || 'Runtime JS Error'}`
            : requestText
      });

      const currentHtml =
        storeProject.codeMode === 'single-html'
          ? storeProject.singleHtml
          : composeSplitToSingleHtml(storeProject.indexHtml, storeProject.styleCss, storeProject.scriptJs);

      const { systemInstruction, userPrompt } = buildHyperDroidPrompt({
        intent,
        userRequest: requestText,
        aspectRatio: storeProject.aspectRatio,
        durationSec: storeProject.durationSec,
        fps: storeProject.fps,
        skills: storeAi.skills,
        currentHtml,
        errorMessage: errorInfo?.message,
        errorLine: errorInfo?.line
      });

      const firstModel = storeAi.settings.modelQueue[0] || 'Gemini';
      storeAi.setGenerationState({
        isGenerating: true,
        lastError: null,
        statusMessage: `Menghubungi ${firstModel}...`,
        activeModelName: firstModel
      });

      try {
        const res = await generateWithFallbackQueue({
          apiKey: storeAi.settings.apiKey,
          modelQueue: storeAi.settings.modelQueue,
          systemInstruction,
          userPrompt,
          signal: controller.signal,
          onStatus: (msg, modelId) => {
            if (controller.signal.aborted) return;
            useAiStudioStore.getState().setGenerationState({ statusMessage: msg, activeModelName: modelId });
          }
        });

        if (controller.signal.aborted) return;

        refreshDailyUsage();
        const applied = applyAiResultToActiveProject(res.text, {
          label: labelText,
          expectedProjectId: targetProjectId
        });
        if (!applied.ok) {
          useAiStudioStore.getState().appendChatMessage(targetProjectId, {
            role: 'error',
            text: applied.error
          });
          useAiStudioStore.getState().setGenerationState({
            isGenerating: false,
            statusMessage: null,
            activeModelName: null,
            lastError: { message: applied.error }
          });
          return;
        }

        useAiStudioStore.getState().appendChatMessage(targetProjectId, {
          role: 'assistant',
          text:
            intent === 'autofix'
              ? `Perbaikan diterapkan dengan ${res.modelUsed}. Preview dimuat ulang.`
              : `Revisi diterapkan dengan ${res.modelUsed}. Preview diperbarui.`,
          modelUsed: res.modelUsed
        });
        useAiStudioStore.getState().setGenerationState({
          isGenerating: false,
          statusMessage: null,
          activeModelName: null,
          lastError: null
        });
        if (intent === 'revise') setPromptInput('');
      } catch (err) {
        if (controller.signal.aborted || (err instanceof GeminiApiError && err.code === 'CANCELLED')) {
          useAiStudioStore.getState().setGenerationState({
            isGenerating: false,
            statusMessage: null,
            activeModelName: null
          });
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        const suggestBridge = err instanceof GeminiApiError ? err.suggestBridge : false;
        useAiStudioStore.getState().appendChatMessage(targetProjectId, {
          role: 'error',
          text: message
        });
        useAiStudioStore.getState().setGenerationState({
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
    },
    [applyAiResultToActiveProject, refreshDailyUsage]
  );

  useEffect(() => {
    if (!pendingAutoFix) return;
    const errPayload = pendingAutoFix;
    setPendingAutoFix(null);

    const storeAi = useAiStudioStore.getState();
    const storeProject = selectActiveProject(useStudioStore.getState());
    const sig = `${errPayload.message}|${errPayload.line || 0}`;
    const gate = consumeAutoFixAttempt(storeProject.id, sig);

    if (!gate.allowed) {
      const limitMsg = `Batas ${gate.maxAttempts}x Auto-Fix otomatis untuk error yang sama tercapai. Gunakan tombol Undo atau perbaiki manual di Editor Kode agar tidak terjadi loop.`;
      storeAi.appendChatMessage(storeProject.id, { role: 'error', text: limitMsg });
      storeAi.setGenerationState({ lastError: { message: limitMsg, suggestBridge: false } });
      return;
    }

    if (storeAi.settings.mode === 'gemini' && storeAi.settings.apiKey.trim()) {
      void runGeminiRevision('autofix', `Perbaiki error runtime secara menyeluruh (percobaan #${gate.attempt}/${gate.maxAttempts})`, {
        message: errPayload.message,
        line: errPayload.line
      });
    } else {
      const currentHtml =
        storeProject.codeMode === 'single-html'
          ? storeProject.singleHtml
          : composeSplitToSingleHtml(storeProject.indexHtml, storeProject.styleCss, storeProject.scriptJs);
      const { fullBridgePrompt } = buildHyperDroidPrompt({
        intent: 'autofix',
        userRequest: 'Perbaiki error runtime ini sampai berjalan mulus.',
        aspectRatio: storeProject.aspectRatio,
        durationSec: storeProject.durationSec,
        fps: storeProject.fps,
        skills: storeAi.skills,
        currentHtml,
        errorMessage: errPayload.message,
        errorLine: errPayload.line
      });
      void copyTextSafe(fullBridgePrompt)
        .then(() => {
          setStatusBanner({
            kind: 'pass',
            text: 'Prompt perbaikan error disalin ke clipboard. Tempel di AI pilihan Anda lalu klik Tempel Hasil.'
          });
        })
        .catch((clipErr) => {
          storeAi.setGenerationState({
            lastError: { message: clipErr instanceof Error ? clipErr.message : String(clipErr) }
          });
        });
      storeAi.appendChatMessage(storeProject.id, {
        role: 'user',
        text: `Auto-Fix Error: ${errPayload.message}`
      });
    }
  }, [consumeAutoFixAttempt, pendingAutoFix, runGeminiRevision, setPendingAutoFix, setStatusBanner]);

  const undoCount = (undoStackByProject[project.id] || []).length;
  const chatMessages = chatHistoryByProject[project.id] || [];
  const activeSkillsCount = skills.filter((s) => s.enabled).length;

  function handleClose() {
    abortRef.current?.abort();
    abortRef.current = null;
    setGenerationState({ isGenerating: false, statusMessage: null, activeModelName: null });
    closeAssistant();
  }

  async function handleCopyRevisionPrompt(customText?: string) {
    const reqText = (customText ?? promptInput).trim();
    if (!reqText) {
      setGenerationState({ lastError: { message: 'Tulis instruksi revisi terlebih dahulu.' } });
      return;
    }
    setGenerationState({ lastError: null });
    try {
      const currentHtml =
        project.codeMode === 'single-html'
          ? project.singleHtml
          : composeSplitToSingleHtml(project.indexHtml, project.styleCss, project.scriptJs);
      const { fullBridgePrompt } = buildHyperDroidPrompt({
        intent: 'revise',
        userRequest: reqText,
        aspectRatio: project.aspectRatio,
        durationSec: project.durationSec,
        fps: project.fps,
        skills,
        currentHtml
      });
      await copyTextSafe(fullBridgePrompt);
      appendChatMessage(project.id, { role: 'user', text: `Prompt Revisi Disalin: ${reqText}` });
      setStatusBanner({ kind: 'pass', text: 'Prompt revisi + kode aktif disalin ke clipboard.' });
    } catch (err) {
      setGenerationState({
        lastError: { message: err instanceof Error ? err.message : String(err) }
      });
    }
  }

  async function handlePasteBridgeRevision() {
    setGenerationState({ lastError: null });
    try {
      const clip = await readClipboardSafe();
      const label = promptInput.trim().slice(0, 36) || 'Tempel Revisi AI';
      const applied = applyAiResultToActiveProject(clip, { label, expectedProjectId: project.id });
      if (!applied.ok) {
        setManualPasteCode(clip);
        setManualPasteOpen(true);
        setGenerationState({ lastError: { message: applied.error } });
        return;
      }
      appendChatMessage(project.id, {
        role: 'assistant',
        text: 'Kode revisi ditempel dari clipboard dan diterapkan ke Editor.'
      });
      setPromptInput('');
    } catch (err) {
      setManualPasteOpen(true);
      setGenerationState({
        lastError: { message: err instanceof Error ? err.message : String(err) }
      });
    }
  }

  function handleApplyManualRevision() {
    const label = promptInput.trim().slice(0, 36) || 'Revisi Manual Bridge';
    const applied = applyAiResultToActiveProject(manualPasteCode, { label, expectedProjectId: project.id });
    if (!applied.ok) {
      setGenerationState({ lastError: { message: applied.error } });
      return;
    }
    appendChatMessage(project.id, {
      role: 'assistant',
      text: 'Kode revisi manual diterapkan ke Editor.'
    });
    setManualPasteCode('');
    setManualPasteOpen(false);
    setPromptInput('');
  }

  function handleSend() {
    const text = promptInput.trim();
    if (!text) {
      setGenerationState({ lastError: { message: 'Masukkan permintaan revisi atau pilih quick chip di atas.' } });
      return;
    }
    if (settings.mode === 'gemini') {
      void runGeminiRevision('revise', text);
    } else {
      void handleCopyRevisionPrompt(text);
    }
  }

  return (
    <div className="ai-modal-backdrop" role="presentation" onClick={handleClose}>
      <div
        ref={sheetRef}
        className="ai-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Asisten AI Studio Editor"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ai-sheet-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            <span style={{ color: 'var(--primary)', display: 'inline-flex', flexShrink: 0 }}>
              <SparklesIcon size={18} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: 'var(--on-surface)' }}>Asisten AI</h2>
              <div style={{ fontSize: '11px', color: 'var(--on-surface-variant)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {project.name} &bull; {activeSkillsCount} Skill Aktif
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            <button
              type="button"
              className="ai-btn-surface"
              style={{ minHeight: '36px', padding: '0 9px' }}
              disabled={isGenerating}
              onClick={() => undoLastAiChange(project.id)}
              title="Kembalikan perubahan AI sebelumnya"
            >
              <UndoIcon size={14} />
              <span>Undo{undoCount > 0 ? ` (${undoCount})` : ''}</span>
            </button>
            <button
              type="button"
              className="btn btn-icon"
              style={{ width: '36px', height: '36px', minWidth: '36px', minHeight: '36px' }}
              onClick={() => openSettings('connection')}
              aria-label="Pengaturan AI dan Skill"
            >
              <SettingsIcon size={15} />
            </button>
            <button
              type="button"
              className="btn btn-icon"
              style={{ width: '36px', height: '36px', minWidth: '36px', minHeight: '36px' }}
              onClick={handleClose}
              aria-label="Tutup Asisten AI"
            >
              <CloseIcon size={15} />
            </button>
          </div>
        </div>

        <div className="ai-sheet-body thin-scroll">
          {/* Quick Mode Switch */}
          <div className="ai-mode-switch" role="tablist" aria-label="Mode Asisten AI">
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
              Tanpa Key (Bridge)
            </button>
          </div>

          {/* Chat History */}
          {chatMessages.length === 0 ? (
            <div className="ai-surface-well" style={{ fontSize: '12px', color: 'var(--on-surface-variant)' }}>
              Minta AI mengubah teks, warna, animasi, atau menambah ketukan audio tanpa keluar dari Editor. Setiap revisi otomatis disimpan di riwayat <strong>Undo</strong>.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {chatMessages.map((m) => (
                <div key={m.id} className={`ai-chat-bubble ${m.role}`}>
                  <div style={{ fontSize: '10px', opacity: 0.75, marginBottom: '3px', fontWeight: 700 }}>
                    {m.role === 'user' ? 'ANDA' : m.role === 'assistant' ? `HYPERDROID AI${m.modelUsed ? ` (${m.modelUsed})` : ''}` : 'GAGAL'}
                  </div>
                  <div>{m.text}</div>
                </div>
              ))}
            </div>
          )}

          {/* Quick Revision Chips */}
          <div className="field-group">
            <span className="field-label">Revisi Cepat</span>
            <div className="ai-chip-row">
              {QUICK_REVISIONS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className="ai-chip"
                  disabled={isGenerating}
                  onClick={() => setPromptInput(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          {isGenerating && (
            <div className="ai-status-loading" role="status">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)' }}>
                  {activeModelName || 'Gemini'} sedang merevisi...
                </div>
                <div style={{ fontSize: '11px', color: 'var(--on-surface-variant)', marginTop: '2px' }}>
                  {statusMessage || 'Memperbarui HTML/CSS/JS tanpa merusak timeline'}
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

          {lastError && (
            <div className="ai-error-box" role="alert">
              <div>{lastError.message}</div>
              {lastError.suggestBridge && settings.mode === 'gemini' && (
                <button
                  type="button"
                  className="ai-btn-yellow"
                  style={{ width: '100%', minHeight: '38px', fontSize: '12px' }}
                  onClick={() => {
                    setMode('bridge');
                    setGenerationState({ lastError: null });
                    if (promptInput.trim()) void handleCopyRevisionPrompt(promptInput);
                  }}
                >
                  Beralih ke Mode Tanpa Key &amp; Salin Prompt Revisi
                </button>
              )}
            </div>
          )}

          {settings.mode === 'bridge' && manualPasteOpen && (
            <div className="ai-card" style={{ gap: '8px' }}>
              <label htmlFor="ai-revise-manual" className="field-label">
                Tempel Kode Revisi dari Chat AI
              </label>
              <textarea
                ref={manualPasteRef}
                id="ai-revise-manual"
                className="textarea"
                rows={4}
                placeholder="Tempel balasan ```html ... ``` hasil revisi AI di sini..."
                value={manualPasteCode}
                onChange={(e) => setManualPasteCode(e.target.value)}
              />
              <button
                type="button"
                className="ai-btn-yellow"
                disabled={!manualPasteCode.trim()}
                onClick={handleApplyManualRevision}
              >
                Terapkan Revisi
              </button>
            </div>
          )}
        </div>

        <div className="ai-sheet-footer">
          <textarea
            aria-label="Instruksi revisi untuk AI"
            className="textarea"
            rows={2}
            style={{ minHeight: '56px', fontFamily: 'var(--font-sans)', fontSize: '13px' }}
            placeholder="Ketik permintaan ubahan (mis. ganti warna aksen ke cyan dan perbesar judul)..."
            value={promptInput}
            disabled={isGenerating}
            onChange={(e) => setPromptInput(e.target.value)}
          />

          {settings.mode === 'gemini' ? (
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="ai-btn-surface"
                onClick={() => openSettings('skills')}
                disabled={isGenerating}
              >
                <SparklesIcon size={14} />
                <span>Skill ({activeSkillsCount})</span>
              </button>
              <button
                type="button"
                className="ai-btn-yellow"
                style={{ flex: 1 }}
                disabled={isGenerating || !promptInput.trim()}
                onClick={handleSend}
              >
                <SendIcon size={15} />
                <span>{isGenerating ? 'Memproses...' : 'Kirim ke Gemini'}</span>
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="ai-btn-yellow"
                  style={{ flex: 1 }}
                  onClick={() => void handleCopyRevisionPrompt()}
                >
                  <CopyIcon size={15} />
                  <span>Salin Prompt Revisi</span>
                </button>
                <button
                  type="button"
                  className="ai-btn-surface"
                  style={{ flex: 1, minHeight: '44px' }}
                  onClick={() => void handlePasteBridgeRevision()}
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
