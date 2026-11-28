import { afterEach, describe, expect, it, vi } from 'vitest';
import { Clipboard } from '@capacitor/clipboard';

vi.mock('@capacitor/clipboard', () => ({
  Clipboard: {
    write: vi.fn(),
    read: vi.fn()
  }
}));
import { BUILT_IN_AI_SKILLS, loadAiSkills, saveAiSkills } from '../../data/aiSkills';
import {
  buildHyperDroidPrompt,
  copyTextSafe,
  extractAndValidateHtml,
  syncHtmlTotalDuration
} from '../aiStudioService';
import {
  GeminiApiError,
  discoverGeminiModels,
  generateWithFallbackQueue,
  loadDailyUsage,
  maskApiKey,
  recordDailyUsage
} from '../geminiClient';
import {
  MAX_AI_UNDO_SNAPSHOTS,
  MAX_AUTOFIX_ATTEMPTS,
  useAiStudioStore
} from '../../store/useAiStudioStore';
import { selectActiveProject, useStudioStore } from '../../store/useStudioStore';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('aiStudioService — Prompt Builder & HTML Extractor', () => {
  it('builds a full-bleed prompt honoring enabled skills, Web Audio, and virtual clock rules', () => {
    const enabledSkills = BUILT_IN_AI_SKILLS.map((s) =>
      s.id === 'skill-audio-synth' || s.id === 'skill-kinetic-type'
        ? { ...s, enabled: true }
        : { ...s, enabled: false }
    );

    const built = buildHyperDroidPrompt({
      intent: 'create',
      userRequest: 'Intro teks neon cyber dengan efek beat',
      aspectRatio: '9:16',
      durationSec: 12,
      fps: 60,
      skills: enabledSkills
    });

    expect(built.systemInstruction).toContain('100vw');
    expect(built.systemInstruction).toContain('100vh');
    expect(built.systemInstruction).toContain('DILARANG memasang `max-width` / `max-height` dalam satuan `px`');
    expect(built.systemInstruction).toContain('window.TOTAL_DURATION = 12;');
    expect(built.systemInstruction).toContain('60 FPS');
    expect(built.systemInstruction).toContain('window.renderFrameAt(sec)');
    expect(built.systemInstruction).toContain('window.setCurrentTime(sec)');
    expect(built.systemInstruction).toContain('window.setProgress(p)');
    expect(built.systemInstruction).toContain('Web Audio API');
    expect(built.systemInstruction).toContain('audio.currentTime');
    expect(built.systemInstruction).toContain('[Tipografi Kinetik - Visual]');
    expect(built.systemInstruction).not.toContain('[Infografik Presisi - Visual]');
    expect(built.userPrompt).toContain('Intro teks neon cyber');
    expect(built.fullBridgePrompt).toContain(built.systemInstruction);
    expect(built.fullBridgePrompt).toContain(built.userPrompt);
  });

  it('extracts valid HTML from ```html fence, generic fence, and raw document, rejecting prose', () => {
    const fencedHtml = [
      'Berikut kode yang kamu minta:',
      '```html',
      '<!DOCTYPE html><html><body style="width:100vw;height:100vh"><div>Ok</div></body></html>',
      '```'
    ].join('\n');
    const r1 = extractAndValidateHtml(fencedHtml);
    expect(r1.ok).toBe(true);
    if (r1.ok) expect(r1.html).toContain('<!DOCTYPE html>');

    const genericFence = '```\n<!DOCTYPE html><html><body><canvas id="c"></canvas></body></html>\n```';
    const r2 = extractAndValidateHtml(genericFence);
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.html).toContain('<canvas id="c">');

    const rawDoc = 'Penjelasan singkat\n<!DOCTYPE html><html><body><main>HyperDroid</main></body></html>';
    const r3 = extractAndValidateHtml(rawDoc);
    expect(r3.ok).toBe(true);
    if (r3.ok) expect(r3.html).toMatch(/^<!DOCTYPE html>/i);

    const emptyRes = extractAndValidateHtml('   ');
    expect(emptyRes.ok).toBe(false);

    const proseOnly = extractAndValidateHtml('Maaf, saya hanya menjelaskan langkahnya tanpa kode.');
    expect(proseOnly.ok).toBe(false);
  });
});

describe('geminiClient — Key Masking, Model Discovery & Fallback Queue', () => {
  it('masks API keys without leaking the full secret', () => {
    expect(maskApiKey('')).toBe('Belum diatur');
    expect(maskApiKey('short')).toBe('••••••••');
    expect(maskApiKey('demo-gemini-key-1234567890-WXYZ')).toBe('demo...WXYZ');
  });

  it('discovers generateContent-capable Gemini models and skips embedding models', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/text-embedding-004',
              displayName: 'Embedding 004',
              supportedGenerationMethods: ['embedContent']
            },
            {
              name: 'models/gemini-2.0-flash',
              displayName: 'Gemini 2.0 Flash',
              supportedGenerationMethods: ['generateContent', 'countTokens']
            },
            {
              name: 'models/gemini-2.5-flash',
              displayName: 'Gemini 2.5 Flash',
              supportedGenerationMethods: ['generateContent']
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const models = await discoverGeminiModels('demo-test-key-123456789');
    expect(models.map((m) => m.id)).toEqual(['gemini-2.5-flash', 'gemini-2.0-flash']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back from HTTP 429 on model #1 to model #2 and records status updates', async () => {
    const statusLog: string[] = [];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Resource has been exhausted (429)' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '```html\n<!DOCTYPE html><html><body><div>OK</div></body></html>\n```' }] } }],
            usageMetadata: { totalTokenCount: 320 }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateWithFallbackQueue({
      apiKey: 'demo-valid-key-123456',
      modelQueue: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
      systemInstruction: 'System rules',
      userPrompt: 'Make motion graphic',
      onStatus: (msg) => statusLog.push(msg)
    });

    expect(result.modelUsed).toBe('gemini-2.5-flash-lite');
    expect(result.attemptedModels).toEqual(['gemini-2.5-flash', 'gemini-2.5-flash-lite']);
    expect(result.totalTokens).toBe(320);
    expect(statusLog.some((m) => m.includes('gemini-2.5-flash-lite'))).toBe(true);
  });

  it('aborts immediately on 401 INVALID_KEY without trying remaining fallback models', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'API key not valid' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    let caught: unknown = null;
    try {
      await generateWithFallbackQueue({
        apiKey: 'demo-invalid-key-12345',
        modelQueue: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
        systemInstruction: 'sys',
        userPrompt: 'usr'
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(GeminiApiError);
    expect(caught).toMatchObject({ code: 'INVALID_KEY' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns QUOTA_EXCEEDED with suggestBridge: true when all queued models hit 429', async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' }
        })
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      generateWithFallbackQueue({
        apiKey: 'demo-quota-key-123456',
        modelQueue: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
        systemInstruction: 'sys',
        userPrompt: 'usr'
      })
    ).rejects.toMatchObject({
      code: 'QUOTA_EXCEEDED',
      suggestBridge: true
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('respects user AbortController cancellation with CANCELLED error', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      generateWithFallbackQueue({
        apiKey: 'demo-cancel-key-12345',
        modelQueue: ['gemini-2.5-flash'],
        systemInstruction: 'sys',
        userPrompt: 'usr',
        signal: controller.signal
      })
    ).rejects.toMatchObject({
      code: 'CANCELLED'
    });
  });
});

describe('useAiStudioStore — Skills CRUD & 15-Snapshot Undo Stack', () => {
  it('supports adding, toggling, updating, and deleting custom skills while protecting built-ins', () => {
    const ai = useAiStudioStore.getState();
    const initialCount = ai.skills.length;

    ai.addCustomSkill({
      name: 'Brand Neon Nusantara',
      description: 'Warna kuning-hitam kontras tinggi',
      instruction: 'Gunakan latar #07080B dan aksen #FACC15 pada teks judul.'
    });

    const afterAdd = useAiStudioStore.getState().skills;
    expect(afterAdd.length).toBe(initialCount + 1);
    const created = afterAdd.find((s) => s.name === 'Brand Neon Nusantara');
    expect(created).toBeDefined();
    expect(created?.isBuiltIn).toBe(false);
    expect(created?.enabled).toBe(true);

    if (!created) return;

    useAiStudioStore.getState().updateCustomSkill(created.id, {
      name: 'Brand Neon V2',
      instruction: 'Gunakan aksen #FACC15 dan transisi 0.4s.'
    });
    const afterUpdate = useAiStudioStore.getState().skills.find((s) => s.id === created.id);
    expect(afterUpdate?.name).toBe('Brand Neon V2');

    useAiStudioStore.getState().toggleSkill(created.id);
    expect(useAiStudioStore.getState().skills.find((s) => s.id === created.id)?.enabled).toBe(false);

    // Deleting built-in skill must be a no-op
    useAiStudioStore.getState().deleteCustomSkill('skill-kinetic-type');
    expect(useAiStudioStore.getState().skills.some((s) => s.id === 'skill-kinetic-type')).toBe(true);

    // Deleting custom skill succeeds
    useAiStudioStore.getState().deleteCustomSkill(created.id);
    expect(useAiStudioStore.getState().skills.some((s) => s.id === created.id)).toBe(false);
  });

  it('caps undo snapshots at 15, restores previous project code cleanly, and handles empty undo safely', () => {
    const active = selectActiveProject(useStudioStore.getState());
    expect(active).toBeDefined();
    const projectId = active.id;

    // Clear existing undo stack for clean assertion if any
    useAiStudioStore.setState((s) => ({
      undoStackByProject: { ...s.undoStackByProject, [projectId]: [] }
    }));

    expect(useAiStudioStore.getState().undoLastAiChange(projectId)).toBe(false);

    // Push 18 revisions sequentially; stack must cap at MAX_AI_UNDO_SNAPSHOTS (15)
    for (let i = 1; i <= MAX_AI_UNDO_SNAPSHOTS + 3; i++) {
      const html = `<!DOCTYPE html><html><body><div id="v${i}">Versi ${i}</div></body></html>`;
      const res = useAiStudioStore.getState().applyAiResultToActiveProject(html, { label: `Revisi #${i}` });
      expect(res.ok).toBe(true);
    }

    const stack = useAiStudioStore.getState().undoStackByProject[projectId];
    expect(stack).toHaveLength(MAX_AI_UNDO_SNAPSHOTS);
    expect(selectActiveProject(useStudioStore.getState()).singleHtml).toContain('Versi 18');

    const undone = useAiStudioStore.getState().undoLastAiChange(projectId);
    expect(undone).toBe(true);
    expect(selectActiveProject(useStudioStore.getState()).singleHtml).toContain('Versi 17');
    expect(useAiStudioStore.getState().undoStackByProject[projectId]).toHaveLength(MAX_AI_UNDO_SNAPSHOTS - 1);
  });
});

describe('Forensic Audit Hardening — HTML Merging, Duration Sync, Clipboard, Usage, Skills & Guards', () => {
  function createMemoryStorage(): Storage {
    const map = new Map<string, string>();
    return {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      key: (idx: number) => Array.from(map.keys())[idx] ?? null,
      removeItem: (k: string) => {
        map.delete(k);
      },
      setItem: (k: string, v: string) => {
        map.set(k, String(v));
      }
    };
  }

  it('picks the fullest HTML doc across multiple fenced blocks, merges CSS/JS, wraps HTML without doctype, and rejects tag-mentioning prose', () => {
    const multiBlock = [
      'Snippet contoh kecil:',
      '```html',
      '<div class="mini">Mini</div>',
      '```',
      'Berikut dokumen lengkapnya:',
      '```html',
      '<!DOCTYPE html><html><head></head><body><main id="stage">Full Scene</main></body></html>',
      '```',
      '```css',
      'body { background: #07080B; }',
      '```',
      '```js',
      'window.TOTAL_DURATION = 15; window.renderFrameAt = () => {};',
      '```'
    ].join('\n');

    const rMulti = extractAndValidateHtml(multiBlock);
    expect(rMulti.ok).toBe(true);
    if (rMulti.ok) {
      expect(rMulti.html).toContain('<main id="stage">Full Scene</main>');
      expect(rMulti.html).toContain('body { background: #07080B; }');
      expect(rMulti.html).toContain('window.TOTAL_DURATION = 15;');
    }

    const noDoctype = '<html><body><div id="scene">Hi</div></body></html>';
    const rWrap = extractAndValidateHtml(noDoctype);
    expect(rWrap.ok).toBe(true);
    if (rWrap.ok) {
      expect(rWrap.html).toMatch(/^<!DOCTYPE html>/i);
    }

    const proseMentioningTag = extractAndValidateHtml(
      'Error: tag <div> tidak ditemukan pada respon karena API error.'
    );
    expect(proseMentioningTag.ok).toBe(false);
  });

  it('syncs existing TOTAL_DURATION or injects window.TOTAL_DURATION cleanly', () => {
    const existing = '<!DOCTYPE html><html><head></head><body><script>window.TOTAL_DURATION = 10;</script></body></html>';
    const updated = syncHtmlTotalDuration(existing, 30);
    expect(updated).toContain('window.TOTAL_DURATION = 30');
    expect(updated).not.toContain('TOTAL_DURATION = 10');

    const missing = '<!DOCTYPE html><html><head></head><body><div>Anim</div></body></html>';
    const injected = syncHtmlTotalDuration(missing, 15);
    expect(injected).toContain('window.TOTAL_DURATION = 15;');
  });

  it('uses execCommand fallback in copyTextSafe and throws honestly when clipboard fails', async () => {
    vi.mocked(Clipboard.write).mockRejectedValue(new Error('No native clipboard in test'));
    vi.stubGlobal('navigator', {});

    const fakeTextArea = {
      value: '',
      style: { cssText: '' },
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
      remove: vi.fn()
    };
    const execCommand = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    vi.stubGlobal('document', {
      createElement: vi.fn(() => fakeTextArea),
      body: { appendChild: vi.fn() },
      execCommand
    });

    await expect(copyTextSafe('Halo HyperDroid')).resolves.toBeUndefined();
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(fakeTextArea.remove).toHaveBeenCalledTimes(1);

    await expect(copyTextSafe('Halo Lagi')).rejects.toThrow(/clipboard ditolak/i);
    expect(fakeTextArea.remove).toHaveBeenCalledTimes(2);
  });

  it('sanitizes corrupted localStorage daily usage and resets when date changes', () => {
    const ls = createMemoryStorage();
    vi.stubGlobal('localStorage', ls);

    ls.setItem('hyperdroid_ai_daily_usage_v1', '{broken json');
    expect(loadDailyUsage().requestCount).toBe(0);
    expect(loadDailyUsage().totalTokens).toBe(0);

    const todayKey = loadDailyUsage().dateKey;
    ls.setItem(
      'hyperdroid_ai_daily_usage_v1',
      JSON.stringify({ dateKey: todayKey, requestCount: 'NaN', totalTokens: -50 })
    );
    expect(loadDailyUsage()).toEqual({ dateKey: todayKey, requestCount: 0, totalTokens: 0 });

    const afterRecord = recordDailyUsage(450);
    expect(afterRecord.requestCount).toBe(1);
    expect(afterRecord.totalTokens).toBe(450);

    ls.setItem(
      'hyperdroid_ai_daily_usage_v1',
      JSON.stringify({ dateKey: '1999-01-01', requestCount: 99, totalTokens: 9999 })
    );
    expect(loadDailyUsage()).toEqual({ dateKey: todayKey, requestCount: 0, totalTokens: 0 });
  });

  it('preserves custom skill categories across persistence and resets built-ins without losing custom skills', () => {
    const ls = createMemoryStorage();
    vi.stubGlobal('localStorage', ls);

    const customSkill = {
      id: 'custom-audio-beat',
      name: 'Synth Trap 808',
      category: 'Audio' as const,
      description: 'Bass 808 sinkron',
      enabled: true,
      isBuiltIn: false,
      instruction: 'Tambahkan bass 808 sinkron timeline.'
    };
    saveAiSkills([...BUILT_IN_AI_SKILLS.map((b) => ({ ...b, enabled: false })), customSkill]);
    const loaded = loadAiSkills();
    expect(loaded.find((s) => s.id === customSkill.id)?.category).toBe('Audio');

    useAiStudioStore.setState({ skills: loaded });
    useAiStudioStore.getState().resetBuiltInSkills();
    const afterReset = useAiStudioStore.getState().skills;
    expect(afterReset.find((s) => s.id === 'skill-kinetic-type')?.enabled).toBe(true);
    expect(afterReset.find((s) => s.id === customSkill.id)?.category).toBe('Audio');
  });

  it('enforces Undo dedup, stale project guard, transparentOverlay accuracy, Auto-Fix 3x cap, and state cleanup', () => {
    const firstActive = selectActiveProject(useStudioStore.getState());
    const pId = firstActive.id;

    // Duplicate Undo suppression
    useAiStudioStore.setState((s) => ({
      undoStackByProject: { ...s.undoStackByProject, [pId]: [] }
    }));
    useAiStudioStore.getState().pushUndoSnapshot(pId, 'Snap 1');
    useAiStudioStore.getState().pushUndoSnapshot(pId, 'Snap 1 Duplikat');
    expect(useAiStudioStore.getState().undoStackByProject[pId]).toHaveLength(1);

    // Stale project guard rejects applying if active project switched
    const staleRes = useAiStudioStore.getState().applyAiResultToActiveProject(
      '<!DOCTYPE html><html><body><div>Changed</div></body></html>',
      { label: 'Stale Check', expectedProjectId: 'proj-other-id' }
    );
    expect(staleRes.ok).toBe(false);

    // Button with background: transparent must NOT flip transparentOverlay on new project
    const created = useAiStudioStore.getState().applyAiResultToNewProject(
      '<!DOCTYPE html><html><head><style>body{background:#07080B;} button{background:transparent;}</style></head><body><button>CTA</button></body></html>',
      { name: 'Button Test', aspectRatio: '9:16', durationSec: 30, label: 'Button Test' }
    );
    expect(created.ok).toBe(true);
    if (created.ok) {
      const createdProj = useStudioStore.getState().projects.find((p) => p.id === created.projectId)!;
      expect(createdProj.transparentOverlay).toBe(false);
      expect(createdProj.durationSec).toBe(30);
      expect(createdProj.singleHtml).toContain('window.TOTAL_DURATION = 30;');

      // Auto-Fix anti-loop cap (max 3 per error signature)
      for (let i = 1; i <= MAX_AUTOFIX_ATTEMPTS; i++) {
        const g = useAiStudioStore.getState().consumeAutoFixAttempt(created.projectId, 'RefErr|10');
        expect(g.allowed).toBe(true);
        expect(g.attempt).toBe(i);
      }
      const blocked = useAiStudioStore.getState().consumeAutoFixAttempt(created.projectId, 'RefErr|10');
      expect(blocked.allowed).toBe(false);

      // New signature resets counter cleanly
      const newSig = useAiStudioStore.getState().consumeAutoFixAttempt(created.projectId, 'TypeErr|22');
      expect(newSig.allowed).toBe(true);
      expect(newSig.attempt).toBe(1);

      // Delete cleanup clears undo/chat/autofix maps
      useAiStudioStore.getState().appendChatMessage(created.projectId, { role: 'user', text: 'hi' });
      useAiStudioStore.getState().clearProjectAiState(created.projectId);
      expect(useAiStudioStore.getState().chatHistoryByProject[created.projectId]).toBeUndefined();
      expect(useAiStudioStore.getState().autoFixTrackerByProject[created.projectId]).toBeUndefined();
      expect(useAiStudioStore.getState().undoStackByProject[created.projectId]).toBeUndefined();
    }
  });
});
