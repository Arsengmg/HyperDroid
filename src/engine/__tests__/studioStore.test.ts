import { describe, expect, it, vi } from 'vitest';
import { flushPendingProjectSave, selectActiveProject, useStudioStore } from '../../store/useStudioStore';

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

    store.setActiveScreen('audio');
    expect(useStudioStore.getState().activeScreen).toBe('audio');
    expect(useStudioStore.getState().inspectorSheetOpen).toBe(false);

    store.setActiveScreen('timeline');
    store.setInspectorSheetOpen(true);
    expect(useStudioStore.getState().inspectorSheetOpen).toBe(true);
    store.setInspectorSheetOpen(false);
    expect(useStudioStore.getState().inspectorSheetOpen).toBe(false);
  });

  it('guards setCurrentTimeSec and stepFrame against zero or NaN fps/duration', () => {
    const store = useStudioStore.getState();
    const active = selectActiveProject(store);
    useStudioStore.setState({
      projects: store.projects.map((p) =>
        p.id === active.id ? { ...p, durationSec: 0, fps: 0 } : p
      )
    });

    store.setCurrentTimeSec(Number.POSITIVE_INFINITY);
    expect(useStudioStore.getState().currentTimeSec).toBe(0);

    store.setCurrentTimeSec(5);
    expect(useStudioStore.getState().currentTimeSec).toBe(0);

    store.stepFrame(Number.NaN);
    expect(Number.isFinite(useStudioStore.getState().currentTimeSec)).toBe(true);
    expect(useStudioStore.getState().currentTimeSec).toBe(0);
  });

  it('coalesces rapid updateActiveProject calls into one localStorage write via debounce and flush', () => {
    flushPendingProjectSave();
    vi.useFakeTimers();
    const setItemSpy = vi.fn();
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: setItemSpy,
      removeItem: () => {}
    });

    try {
      const store = useStudioStore.getState();
      store.updateActiveProject({ seed: 101 }, { recordHistory: false });
      store.updateActiveProject({ seed: 202 }, { recordHistory: false });
      store.updateActiveProject({ seed: 303 }, { recordHistory: false });

      expect(setItemSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(450);
      expect(setItemSpy).toHaveBeenCalledTimes(1);
      expect(selectActiveProject(useStudioStore.getState()).seed).toBe(303);

      store.updateActiveProject({ seed: 404 }, { recordHistory: false });
      flushPendingProjectSave();
      expect(setItemSpy).toHaveBeenCalledTimes(2);
      expect(selectActiveProject(useStudioStore.getState()).seed).toBe(404);
    } finally {
      flushPendingProjectSave();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
