import { describe, expect, it } from 'vitest';
import { selectActiveProject, useStudioStore } from '../../store/useStudioStore';

describe('useStudioStore Stitch audio & navigation actions', () => {
  it('generates quantized beat markers clamped to active duration and clears them', () => {
    const store = useStudioStore.getState();
    store.updateActiveProject({ durationSec: 4 }, { recordHistory: false });
    store.generateQuantizedBeatMarkers(120, '1/4');

    const active = selectActiveProject(useStudioStore.getState());
    // At 120 BPM (0.5s per 1/4 beat) over 4s => 0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4 (9 markers)
    expect(active.beatMarkers).toHaveLength(9);
    expect(active.beatMarkers[0].timeSec).toBe(0);
    expect(active.beatMarkers[1].timeSec).toBe(0.5);
    expect(active.beatMarkers[8].timeSec).toBe(4);

    store.clearBeatMarkers();
    expect(selectActiveProject(useStudioStore.getState()).beatMarkers).toHaveLength(0);
  });

  it('clamps masterGainDb and toggles monoSum, snapToGrid, and activeScreen', () => {
    const store = useStudioStore.getState();
    store.setMasterGainDb(12);
    expect(useStudioStore.getState().masterGainDb).toBe(6);
    store.setMasterGainDb(-40);
    expect(useStudioStore.getState().masterGainDb).toBe(-24);

    const prevMono = useStudioStore.getState().monoSum;
    store.toggleMonoSum();
    expect(useStudioStore.getState().monoSum).toBe(!prevMono);

    const prevSnap = useStudioStore.getState().snapToGrid;
    store.toggleSnapToGrid();
    expect(useStudioStore.getState().snapToGrid).toBe(!prevSnap);

    store.setActiveScreen('layers');
    expect(useStudioStore.getState().activeScreen).toBe('layers');
    expect(useStudioStore.getState().inspectorSheetOpen).toBe(true);

    store.setInspectorSheetOpen(false);
    expect(useStudioStore.getState().activeScreen).toBe('timeline');
  });
});
