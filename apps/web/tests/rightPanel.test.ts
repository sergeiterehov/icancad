import { describe, expect, it } from 'vitest';
import { MAX_DOCK_WIDTH, MIN_DOCK_WIDTH, useUiStore } from '../src/stores/uiStore';

describe('right panel', () => {
  it('keeps the settings tab of each super-object apart', () => {
    useUiStore.setState({ rightPanelTabs: {} });
    useUiStore.getState().setRightPanelTab('model_a', 'sections');
    useUiStore.getState().setRightPanelTab('model_b', 'selection');
    expect(useUiStore.getState().rightPanelTabs).toEqual({
      model_a: 'sections',
      model_b: 'selection',
    });
  });

  it('keeps a dragged dock width inside the room the window has', () => {
    useUiStore.setState({ dockWidths: { left: 300, right: 312 } });
    useUiStore.getState().setDockWidth('right', 5000);
    expect(useUiStore.getState().dockWidths.right).toBe(MAX_DOCK_WIDTH);
    useUiStore.getState().setDockWidth('right', 10);
    expect(useUiStore.getState().dockWidths.right).toBe(MIN_DOCK_WIDTH);
    useUiStore.getState().setDockWidth('left', 380.4);
    expect(useUiStore.getState().dockWidths).toEqual({ left: 380, right: MIN_DOCK_WIDTH });
  });
});
