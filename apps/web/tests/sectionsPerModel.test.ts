import { describe, expect, it } from 'vitest';
import { useUiStore } from '../src/stores/uiStore';

describe('sections per super-object', () => {
  it('keeps the switches of one model away from another', () => {
    useUiStore.setState({
      sectionEnabledByModel: {},
      sectionHandlesVisibleByModel: {},
      sketchSectionEnabledByModel: {},
    });
    const ui = useUiStore.getState();
    ui.setSectionEnabled('model_a', true);
    ui.setSectionHandlesVisible('model_a', false);
    ui.setSketchSectionEnabled('model_a', false);

    let state = useUiStore.getState();
    expect(state.sectionEnabledByModel.model_a).toBe(true);
    expect(state.sketchSectionEnabledByModel.model_a).toBe(false);
    expect(state.sectionHandlesVisibleByModel.model_a).toBe(false);
    // Nothing was recorded for the other model: it reads its own defaults.
    expect(state.sectionEnabledByModel.model_b).toBeUndefined();
    expect(state.sketchSectionEnabledByModel.model_b).toBeUndefined();

    ui.setSectionEnabled('model_b', true);
    ui.setSketchSectionEnabled('model_b', false);
    state = useUiStore.getState();
    expect(state.sectionEnabledByModel.model_b).toBe(true);
    expect(state.sketchSectionEnabledByModel.model_b).toBe(false);
    // The first model keeps what it was given.
    expect(state.sketchSectionEnabledByModel.model_a).toBe(false);
  });

  it('turning sections on in one super-object leaves the other off', () => {
    useUiStore.setState({ sectionEnabledByModel: {}, sketchSectionEnabledByModel: {} });
    useUiStore.getState().setSectionEnabled('model_a', true);
    useUiStore.getState().setSectionEnabled('model_b', false);
    const state = useUiStore.getState();
    expect(state.sectionEnabledByModel.model_a).toBe(true);
    expect(state.sectionEnabledByModel.model_b).toBe(false);
  });
});
