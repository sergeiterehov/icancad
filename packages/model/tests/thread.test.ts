import { describe, expect, it } from 'vitest';
import {
  activeModel,
  applyCommand,
  createProject,
  featureBodyId,
  featureParameterSpecs,
  getFeatureDependencies,
  ISO_EXTERNAL_HEIGHT,
  isoMetricProfile,
  parseProject,
  threadRootFlat,
  type PrimitiveFeature,
  type ThreadFeature,
} from '../src/index';

const transform = {
  translation: [0, 0, 0] as [number, number, number],
  rotation: [0, 0, 0] as [number, number, number],
  scale: 1,
};

const cylinder: PrimitiveFeature = {
  id: 'feat_cylinder',
  name: 'Bolt',
  suppressed: false,
  type: 'primitive',
  kind: 'cylinder',
  params: { radius: 5, height: 20 },
  transform,
};

function threadFeature(): ThreadFeature {
  return {
    id: 'feat_thread',
    name: 'Thread',
    suppressed: false,
    type: 'thread',
    mode: 'cut',
    hand: 'right',
    faceRefs: [
      {
        bodyId: featureBodyId('feat_cylinder'),
        name: 'feat_cylinder/side',
        normal: [1, 0, 0],
        origin: [5, 0, 10],
      },
    ],
    profile: isoMetricProfile('M10x1.5', true),
    length: 7.5,
    through: false,
    offset: -1,
    secondLength: 0,
    inverted: false,
  };
}

describe('thread feature', () => {
  it('stores and reads a thread through the project schema', () => {
    const withBody = applyCommand(
      applyCommand(createProject('Threads', 'Bolt'), { type: 'feature/add', feature: cylinder }),
      {
        type: 'body/add',
        body: { id: featureBodyId('feat_cylinder'), createdBy: 'feat_cylinder' },
      },
    );
    const project = applyCommand(withBody, { type: 'feature/add', feature: threadFeature() });
    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    const feature = activeModel(parsed).features.find(
      (candidate): candidate is ThreadFeature => candidate.type === 'thread',
    );
    expect(feature?.mode).toBe('cut');
    expect(feature?.profile.size).toBe('M10x1.5');
    expect(feature?.offset).toBe(-1);
    expect(parsed.schemaVersion).toBe(12);
  });

  it('reads a version 9 project as the current version', () => {
    const project = createProject('Old', 'Model');
    const parsed = parseProject({ ...project, schemaVersion: 9 });
    expect(parsed.schemaVersion).toBe(12);
  });

  it('exposes the profile and placement as formula parameters', () => {
    const specs = featureParameterSpecs(threadFeature());
    expect(specs.map((spec) => spec.path)).toEqual([
      'profile.pitch',
      'profile.angle',
      'profile.height',
      'profile.crestFlat',
      'profile.rootRadius',
      'profile.allowance',
      'length',
      'secondLength',
      'offset',
    ]);
  });

  it('derives a positive root flat from the ISO profile', () => {
    const profile = isoMetricProfile('M10x1.5', true);
    expect(profile.height).toBeCloseTo(1.5 * ISO_EXTERNAL_HEIGHT, 6);
    expect(
      threadRootFlat({
        pitch: profile.pitch as number,
        angle: profile.angle as number,
        height: profile.height as number,
        crestFlat: profile.crestFlat as number,
      }),
    ).toBeCloseTo(0.25, 2);
  });

  it('depends on the body that owns the threaded face', () => {
    const project = applyCommand(
      applyCommand(createProject('Threads', 'Bolt'), {
        type: 'feature/add',
        feature: cylinder,
      }),
      {
        type: 'body/add',
        body: { id: featureBodyId('feat_cylinder'), createdBy: 'feat_cylinder' },
      },
    );
    expect(getFeatureDependencies(threadFeature(), activeModel(project))).toEqual([
      'feat_cylinder',
    ]);
  });
});
