import React, { useEffect, useRef, useState } from 'react';
import { useStudioStore } from '../store/useStudioStore';
import { useAiStudioStore } from '../store/useAiStudioStore';
import { discoverGeminiModels, GeminiApiError, maskApiKey } from '../services/geminiClient';
import type { AiSkillCategory } from '../data/aiSkills';
import { useAiViewportHeight } from './useAiViewportHeight';
import { useDialogA11y } from './useDialogA11y';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CloseIcon,
  EyeIcon,
  EyeOffIcon,
  KeyIcon,
  PlusIcon,
  SparklesIcon,
  TrashIcon
} from './Icons';

export const AiSettingsSheet: React.FC = () => {
  const open = useAiStudioStore((s) => s.settingsOpen);
  if (!open) return null;
  return <AiSettingsSheetContent />;
};

const AiSettingsSheetContent: React.FC = () => {
  useAiViewportHeight(true);

  const tab = useAiStudioStore((s) => s.settingsTab);
  const settings = useAiStudioStore((s) => s.settings);
  const skills = useAiStudioStore((s) => s.skills);
  const dailyUsage = useAiStudioStore((s) => s.dailyUsage);

  const closeSettings = useAiStudioStore((s) => s.closeSettings);
  const openSettings = useAiStudioStore((s) => s.openSettings);
  const setMode = useAiStudioStore((s) => s.setMode);
  const setApiKey = useAiStudioStore((s) => s.setApiKey);
  const clearApiKey = useAiStudioStore((s) => s.clearApiKey);
  const setAvailableModels = useAiStudioStore((s) => s.setAvailableModels);
  const moveModelInQueue = useAiStudioStore((s) => s.moveModelInQueue);
  const addModelToQueue = useAiStudioStore((s) => s.addModelToQueue);
  const removeModelFromQueue = useAiStudioStore((s) => s.removeModelFromQueue);
  const resetModelQueue = useAiStudioStore((s) => s.resetModelQueue);
  const toggleSkill = useAiStudioStore((s) => s.toggleSkill);
  const addCustomSkill = useAiStudioStore((s) => s.addCustomSkill);
  const updateCustomSkill = useAiStudioStore((s) => s.updateCustomSkill);
  const deleteCustomSkill = useAiStudioStore((s) => s.deleteCustomSkill);
  const resetBuiltInSkills = useAiStudioStore((s) => s.resetBuiltInSkills);

  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);

  const [keyInput, setKeyInput] = useState(settings.apiKey);
  const [showKey, setShowKey] = useState(false);
  const [checkingKey, setCheckingKey] = useState(false);
  const [connFeedback, setConnFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [selectedExtraModel, setSelectedExtraModel] = useState('');

  const [customFormOpen, setCustomFormOpen] = useState(false);
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [skillName, setSkillName] = useState('');
  const [skillCategory, setSkillCategory] = useState<AiSkillCategory>('Kustom');
  const [skillDesc, setSkillDesc] = useState('');
  const [skillInst, setSkillInst] = useState('');

  const checkAbortRef = useRef<AbortController | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y(true, sheetRef, handleClose);

  useEffect(() => {
    setKeyInput(settings.apiKey);
  }, [settings.apiKey]);

  useEffect(() => {
    return () => {
      checkAbortRef.current?.abort();
      checkAbortRef.current = null;
    };
  }, []);

  function handleClose() {
    checkAbortRef.current?.abort();
    checkAbortRef.current = null;
    setCheckingKey(false);
    closeSettings();
  }

  async function handleTestAndLoadModels() {
    setConnFeedback(null);
    const trimmed = keyInput.trim();
    if (!trimmed) {
      setConnFeedback({ kind: 'err', text: 'Masukkan API Key Gemini terlebih dahulu.' });
      return;
    }

    setApiKey(trimmed);
    checkAbortRef.current?.abort();
    const controller = new AbortController();
    checkAbortRef.current = controller;
    setCheckingKey(true);

    try {
      const models = await discoverGeminiModels(trimmed, controller.signal);
      if (controller.signal.aborted) return;
      setAvailableModels(models, true);
      setConnFeedback({
        kind: 'ok',
        text: `Kunci valid! ${models.length} model Gemini aktif dimuat ke antrean.`
      });
      setStatusBanner({ kind: 'pass', text: `API Gemini terhubung (${models.length} model siap dipakai).` });
    } catch (err) {
      if (controller.signal.aborted || (err instanceof GeminiApiError && err.code === 'CANCELLED')) {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setConnFeedback({ kind: 'err', text: msg });
    } finally {
      setCheckingKey(false);
      if (checkAbortRef.current === controller) checkAbortRef.current = null;
    }
  }

  function startAddSkill() {
    setEditingSkillId(null);
    setSkillName('');
    setSkillCategory('Kustom');
    setSkillDesc('');
    setSkillInst('');
    setCustomFormOpen(true);
  }

  function startEditSkill(id: string) {
    const target = skills.find((s) => s.id === id);
    if (!target || target.isBuiltIn) return;
    setEditingSkillId(target.id);
    setSkillName(target.name);
    setSkillCategory(target.category);
    setSkillDesc(target.description);
    setSkillInst(target.instruction);
    setCustomFormOpen(true);
  }

  function handleSaveSkillForm() {
    if (!skillName.trim() || !skillInst.trim()) return;
    if (editingSkillId) {
      updateCustomSkill(editingSkillId, {
        name: skillName,
        description: skillDesc,
        instruction: skillInst
      });
    } else {
      addCustomSkill({
        name: skillName,
        category: skillCategory,
        description: skillDesc,
        instruction: skillInst
      });
    }
    setCustomFormOpen(false);
    setEditingSkillId(null);
  }

  const extraModels = settings.availableModels.filter((m) => !settings.modelQueue.includes(m.id));
  const enabledSkillsCount = skills.filter((s) => s.enabled).length;

  return (
    <div className="ai-modal-backdrop" role="presentation" onClick={handleClose}>
      <div
        ref={sheetRef}
        className="ai-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Pengaturan AI dan Skill"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ai-sheet-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ color: 'var(--primary)', display: 'inline-flex' }}>
              <SparklesIcon size={18} />
            </span>
            <div>
              <h2 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: 'var(--on-surface)' }}>
                Pengaturan AI &amp; Skill
              </h2>
              <div style={{ fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                {settings.mode === 'gemini' ? 'Mode Default: Gemini BYOK' : 'Mode Default: Tanpa Key'}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-icon"
            style={{ width: '36px', height: '36px', minWidth: '36px', minHeight: '36px' }}
            onClick={handleClose}
            aria-label="Tutup Pengaturan AI"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        {/* 2 Clean Tabs */}
        <div style={{ padding: '10px 16px 0', background: 'var(--surface-lowest)' }}>
          <div className="ai-mode-switch" role="tablist" aria-label="Kategori Pengaturan AI">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'connection'}
              className={`ai-mode-btn ${tab === 'connection' ? 'active' : ''}`}
              onClick={() => openSettings('connection')}
            >
              Koneksi AI
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'skills'}
              className={`ai-mode-btn ${tab === 'skills' ? 'active' : ''}`}
              onClick={() => openSettings('skills')}
            >
              Skill AI ({enabledSkillsCount}/{skills.length})
            </button>
          </div>
        </div>

        <div className="ai-sheet-body thin-scroll">
          {tab === 'connection' ? (
            <>
              {/* Mode Default */}
              <div className="ai-card">
                <div className="row-between">
                  <strong style={{ fontSize: '13px', color: 'var(--on-surface)' }}>Mode AI Utama</strong>
                  <span className={settings.mode === 'gemini' ? 'ai-badge-yellow' : 'ai-badge-emerald'}>
                    {settings.mode === 'gemini' ? 'Gemini API' : 'Tanpa Key'}
                  </span>
                </div>
                <div className="ai-pill-group">
                  <button
                    type="button"
                    className={`ai-pill ${settings.mode === 'gemini' ? 'active' : ''}`}
                    onClick={() => setMode('gemini')}
                  >
                    Gemini API (BYOK)
                  </button>
                  <button
                    type="button"
                    className={`ai-pill ${settings.mode === 'bridge' ? 'active' : ''}`}
                    onClick={() => setMode('bridge')}
                  >
                    Tanpa Key (Gratis)
                  </button>
                </div>
                <p style={{ margin: 0, fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                  Mode Tanpa Key bekerja 100% gratis bersama ChatGPT, Claude, atau Gemini Web lewat fitur salin-tempel 1 ketuk.
                </p>
              </div>

              {/* API Key Input & Discovery */}
              <div className="ai-card">
                <div className="row-between">
                  <strong style={{ fontSize: '13px', display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--on-surface)' }}>
                    <KeyIcon size={15} />
                    <span>API Key Gemini</span>
                  </strong>
                  <span className="tabular" style={{ fontSize: '11px', color: settings.apiKey ? 'var(--primary)' : 'var(--on-surface-variant)' }}>
                    {maskApiKey(settings.apiKey)}
                  </span>
                </div>

                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <input
                    type={showKey ? 'text' : 'password'}
                    className="input mono"
                    aria-label="API Key Gemini"
                    placeholder="AIzaSy..."
                    value={keyInput}
                    onChange={(e) => {
                      setKeyInput(e.target.value);
                      setApiKey(e.target.value);
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-icon"
                    style={{ minHeight: '44px', width: '44px', minWidth: '44px' }}
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? 'Sembunyikan API Key' : 'Lihat API Key'}
                  >
                    {showKey ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                  </button>
                </div>

                <p style={{ margin: 0, fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                  Di browser Web, API key hanya disimpan pada sesi tab aktif (sessionStorage) dan dihapus saat tab ditutup; jangan gunakan API key produksi di komputer umum.
                </p>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="ai-btn-yellow"
                    style={{ flex: 1, minWidth: '180px' }}
                    disabled={checkingKey}
                    onClick={() => void handleTestAndLoadModels()}
                  >
                    {checkingKey ? 'Memeriksa Kunci...' : 'Cek Kunci & Muat Model'}
                  </button>
                  {settings.apiKey && (
                    <button
                      type="button"
                      className="ai-btn-rose"
                      style={{ minHeight: '44px' }}
                      onClick={() => {
                        clearApiKey();
                        setKeyInput('');
                        setConnFeedback(null);
                      }}
                    >
                      Hapus Kunci
                    </button>
                  )}
                </div>

                {connFeedback && (
                  <div
                    className={connFeedback.kind === 'ok' ? 'ai-badge-emerald' : 'ai-error-box'}
                    role="status"
                    style={{ borderRadius: '10px', padding: '8px 10px' }}
                  >
                    {connFeedback.text}
                  </div>
                )}
              </div>

              {/* Fallback Model Queue */}
              <div className="ai-card">
                <div className="row-between">
                  <strong style={{ fontSize: '13px', color: 'var(--on-surface)' }}>Antrean Cadangan Model</strong>
                  <button
                    type="button"
                    className="ai-btn-surface"
                    style={{ minHeight: '30px', padding: '0 8px', fontSize: '11px' }}
                    onClick={resetModelQueue}
                  >
                    Reset Urutan
                  </button>
                </div>
                <p style={{ margin: 0, fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                  Jika model prioritas 1 terkena limit (429) atau sibuk (503), otomatis lanjut ke model berikutnya.
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {settings.modelQueue.map((modelId, idx) => (
                    <div key={modelId} className="ai-surface-well row-between">
                      <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span
                          className="tabular"
                          style={{
                            fontSize: '11px',
                            fontWeight: 700,
                            color: idx === 0 ? 'var(--primary)' : 'var(--on-surface-variant)'
                          }}
                        >
                          #{idx + 1}
                        </span>
                        <span className="mono" style={{ fontSize: '12px', color: 'var(--on-surface)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {modelId}
                        </span>
                      </div>

                      <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn btn-icon"
                          style={{ width: '32px', height: '32px', minWidth: '32px', minHeight: '32px' }}
                          disabled={idx === 0}
                          aria-label={`Naikkan prioritas ${modelId}`}
                          onClick={() => moveModelInQueue(idx, -1)}
                        >
                          <ArrowUpIcon />
                        </button>
                        <button
                          type="button"
                          className="btn btn-icon"
                          style={{ width: '32px', height: '32px', minWidth: '32px', minHeight: '32px' }}
                          disabled={idx === settings.modelQueue.length - 1}
                          aria-label={`Turunkan prioritas ${modelId}`}
                          onClick={() => moveModelInQueue(idx, 1)}
                        >
                          <ArrowDownIcon />
                        </button>
                        {settings.modelQueue.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-icon btn-danger"
                            style={{ width: '32px', height: '32px', minWidth: '32px', minHeight: '32px' }}
                            aria-label={`Hapus ${modelId} dari antrean`}
                            onClick={() => removeModelFromQueue(modelId)}
                          >
                            <TrashIcon size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {extraModels.length > 0 && (
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <select
                      aria-label="Tambah model Gemini ke antrean"
                      className="select mono"
                      style={{ fontSize: '12px', flex: 1 }}
                      value={selectedExtraModel || extraModels[0].id}
                      onChange={(e) => setSelectedExtraModel(e.target.value)}
                    >
                      {extraModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="ai-btn-surface"
                      style={{ minHeight: '44px' }}
                      onClick={() => {
                        const target = selectedExtraModel || extraModels[0]?.id;
                        if (target) {
                          addModelToQueue(target);
                          setSelectedExtraModel('');
                        }
                      }}
                    >
                      <PlusIcon size={14} />
                      <span>Tambah</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Daily Usage Stats */}
              <div className="ai-card">
                <div className="row-between">
                  <strong style={{ fontSize: '13px', color: 'var(--on-surface)' }}>Statistik Harian Lokal</strong>
                  <span className="tabular" style={{ fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                    {dailyUsage.dateKey}
                  </span>
                </div>
                <div className="kv-grid-2">
                  <div className="ai-surface-well">
                    <div className="field-label">Permintaan Hari Ini</div>
                    <div className="tabular" style={{ fontSize: '16px', fontWeight: 700, color: 'var(--primary)', marginTop: '3px' }}>
                      {dailyUsage.requestCount}
                    </div>
                  </div>
                  <div className="ai-surface-well">
                    <div className="field-label">Total Token Terpakai</div>
                    <div className="tabular" style={{ fontSize: '16px', fontWeight: 700, color: 'var(--tertiary)', marginTop: '3px' }}>
                      {dailyUsage.totalTokens.toLocaleString()}
                    </div>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0 }}>
                  <strong style={{ fontSize: '13px', color: 'var(--on-surface)' }}>Daftar Skill Modular</strong>
                  <div style={{ fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                    Aktifkan gaya visual &amp; aturan performa untuk kedua mode AI
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                  <button
                    type="button"
                    className="ai-btn-surface"
                    style={{ minHeight: '36px', padding: '0 10px', fontSize: '11px' }}
                    onClick={() => {
                      resetBuiltInSkills();
                      setStatusBanner({ kind: 'pass', text: 'Skill bawaan dikembalikan ke pengaturan default.' });
                    }}
                  >
                    Reset Bawaan
                  </button>
                  <button
                    type="button"
                    className="ai-btn-yellow"
                    style={{ minHeight: '36px', padding: '0 12px', fontSize: '12px' }}
                    onClick={startAddSkill}
                  >
                    <PlusIcon size={14} />
                    <span>Buat Skill</span>
                  </button>
                </div>
              </div>

              {customFormOpen && (
                <div className="ai-card" style={{ borderColor: 'rgba(78, 222, 163, 0.45)' }}>
                  <strong style={{ fontSize: '13px', color: 'var(--primary)' }}>
                    {editingSkillId ? 'Edit Skill Kustom' : 'Skill Kustom Baru'}
                  </strong>
                  <div className="ai-grid-2">
                    <div className="field-group">
                      <label htmlFor="skill-name-inp" className="field-label">Nama Skill</label>
                      <input
                        id="skill-name-inp"
                        type="text"
                        className="input"
                        placeholder="Mis. Neon Cyberpunk"
                        value={skillName}
                        onChange={(e) => setSkillName(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="skill-cat-sel" className="field-label">Kategori</label>
                      <select
                        id="skill-cat-sel"
                        className="select"
                        value={skillCategory}
                        disabled={Boolean(editingSkillId)}
                        onChange={(e) => setSkillCategory(e.target.value as AiSkillCategory)}
                      >
                        <option value="Kustom">Kustom</option>
                        <option value="Visual">Visual</option>
                        <option value="Motion">Motion</option>
                        <option value="Bisnis">Bisnis</option>
                        <option value="Audio">Audio</option>
                        <option value="Performa">Performa</option>
                      </select>
                    </div>
                  </div>
                  <div className="field-group">
                    <label htmlFor="skill-desc-inp" className="field-label">Deskripsi Singkat (1 Baris)</label>
                    <input
                      id="skill-desc-inp"
                      type="text"
                      className="input"
                      placeholder="Ringkasan kegunaan skill"
                      value={skillDesc}
                      onChange={(e) => setSkillDesc(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="skill-inst-inp" className="field-label">Instruksi ke AI</label>
                    <textarea
                      id="skill-inst-inp"
                      className="textarea"
                      rows={3}
                      style={{ minHeight: '72px', fontFamily: 'var(--font-sans)' }}
                      placeholder="Tuliskan aturan desain, animasi, warna, atau teknik yang wajib diikuti AI..."
                      value={skillInst}
                      onChange={(e) => setSkillInst(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                    <button type="button" className="ai-btn-surface" onClick={() => setCustomFormOpen(false)}>
                      Batal
                    </button>
                    <button
                      type="button"
                      className="ai-btn-yellow"
                      style={{ minHeight: '38px' }}
                      disabled={!skillName.trim() || !skillInst.trim()}
                      onClick={handleSaveSkillForm}
                    >
                      Simpan Skill
                    </button>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {skills.map((skill) => (
                  <div key={skill.id} className="ai-card" style={{ gap: '8px', padding: '12px 14px' }}>
                    <div className="row-between">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '13px', color: 'var(--on-surface)' }}>{skill.name}</strong>
                          <span className="badge">{skill.category}</span>
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--on-surface-variant)', marginTop: '2px' }}>
                          {skill.description}
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={skill.enabled}
                        aria-label={`Aktifkan skill ${skill.name}`}
                        className="ai-toggle-switch"
                        onClick={() => toggleSkill(skill.id)}
                      >
                        <span className="ai-toggle-thumb" />
                      </button>
                    </div>

                    {!skill.isBuiltIn && (
                      <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="ai-btn-surface"
                          style={{ minHeight: '30px', fontSize: '11px', padding: '0 10px' }}
                          onClick={() => startEditSkill(skill.id)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="ai-btn-rose"
                          style={{ minHeight: '30px', fontSize: '11px', padding: '0 10px' }}
                          onClick={() => deleteCustomSkill(skill.id)}
                        >
                          Hapus
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
