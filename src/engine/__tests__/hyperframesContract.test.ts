import { describe, expect, it } from 'vitest';
import {
  deleteClipInHtml,
  duplicateClipInHtml,
  insertClipBlockIntoHtml,
  patchClipTimingInHtml,
  patchElementPropsInHtml,
  parseCompositionClips,
  splitClipInHtml
} from '../hyperframesContract';
import { autoFixHyperframesContract, lintHyperframesProject } from '../hyperframesLinter';
import { SHADER_TRANSITION_CATALOG } from '../shaderTransitions';
import { REGISTRY_BLOCKS } from '../blocksRegistry';
import { useStudioStore } from '../../store/useStudioStore';

describe('hyperframesContract', () => {
  const sampleHtml = `
    <body data-composition-id="main" data-duration="12" data-fps="30">
      <div id="clip-1" class="clip" data-start="0.00" data-duration="4.00" data-track-index="0" data-track-kind="graphics">HELLO</div>
      <div id="clip-2" class="clip" data-start="4.00" data-duration="4.00" data-track-index="1" data-track-kind="captions">WORLD</div>
    </body>
  `;

  it('parses composition metadata and .clip spans', () => {
    const meta = parseCompositionClips(sampleHtml, 10, 30);
    expect(meta.compositionId).toBe('main');
    expect(meta.durationSec).toBe(12);
    expect(meta.clips).toHaveLength(2);
    expect(meta.clips[0].id).toBe('clip-1');
    expect(meta.clips[1].trackKind).toBe('captions');
  });

  it('supports non-destructive move/trim, split, duplicate, delete, insert, and element patch', () => {
    const moved = patchClipTimingInHtml(sampleHtml, 'clip-1', 1.25, 3.5, 2);
    const metaMoved = parseCompositionClips(moved, 12, 30);
    expect(metaMoved.clips[0].startSec).toBe(1.25);
    expect(metaMoved.clips[0].durationSec).toBe(3.5);
    expect(metaMoved.clips[0].trackIndex).toBe(2);

    const split = splitClipInHtml(sampleHtml, 'clip-1', 2.0);
    const metaSplit = parseCompositionClips(split, 12, 30);
    expect(metaSplit.clips).toHaveLength(3);
    expect(metaSplit.clips[0].durationSec).toBe(2);
    expect(metaSplit.clips[1].startSec).toBe(2);

    const dup = duplicateClipInHtml(sampleHtml, 'clip-1');
    expect(parseCompositionClips(dup, 12, 30).clips).toHaveLength(3);

    const del = deleteClipInHtml(sampleHtml, 'clip-2');
    expect(parseCompositionClips(del, 12, 30).clips).toHaveLength(1);

    const patchedEl = patchElementPropsInHtml(sampleHtml, 'clip-1', {
      textContent: 'UPDATED',
      color: '#2BD496',
      tx: 24,
      ty: -12,
      scale: 1.2,
      rotateDeg: 15
    });
    expect(patchedEl).toContain('>UPDATED<');
    expect(patchedEl).toContain('color: #2BD496');
    expect(patchedEl).toContain('translate: 24px -12px');

    const inserted = insertClipBlockIntoHtml(sampleHtml, '<div id="clip-3" class="clip" data-start="8" data-duration="2">NEW</div>');
    expect(parseCompositionClips(inserted, 12, 30).clips).toHaveLength(3);
  });
});

describe('hyperframesLinter & autoFix', () => {
  it('flags contract errors and auto-fixes mechanical violations', () => {
    const broken = {
      ...REGISTRY_BLOCKS[0].projectTemplate,
      singleHtml: `<html><body>
        <div id="bad-clip" class="clip">No timing</div>
        <audio src="/assets/bgm.mp3" autoplay crossorigin="anonymous"></audio>
        <script>gsap.to('#other', { x: 10, repeat: -1 });</script>
      </body></html>`
    };
    const findings = lintHyperframesProject(broken);
    const rules = findings.map((f) => f.ruleId);
    expect(rules).toContain('HF002');
    expect(rules).toContain('HF003');
    expect(rules).toContain('HF005');
    expect(rules).toContain('HF006');
    expect(rules).toContain('HF007');

    const fixPatch = autoFixHyperframesContract(broken);
    const fixed = { ...broken, ...fixPatch };
    const afterFindings = lintHyperframesProject(fixed);
    expect(afterFindings.filter((f) => f.severity === 'error')).toHaveLength(0);
  });
});

describe('shader catalog & 50-step Undo/Redo store', () => {
  it('ships 8 offline shader transitions and supports undo/redo cleanly', () => {
    expect(SHADER_TRANSITION_CATALOG.length).toBe(8);
    expect(REGISTRY_BLOCKS.length).toBeGreaterThanOrEqual(6);

    const store = useStudioStore.getState();
    const initialName = store.projects[0].name;
    store.updateActiveProject({ aspectRatio: '16:9' });
    expect(useStudioStore.getState().projects[0].aspectRatio).toBe('16:9');
    expect(useStudioStore.getState().historyPast.length).toBeGreaterThan(0);

    useStudioStore.getState().undo();
    expect(useStudioStore.getState().projects[0].aspectRatio).toBe('9:16');
    useStudioStore.getState().redo();
    expect(useStudioStore.getState().projects[0].aspectRatio).toBe('16:9');
    expect(useStudioStore.getState().projects[0].name).toBe(initialName);
  });
});
