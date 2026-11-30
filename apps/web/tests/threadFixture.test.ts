import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KernelEngine } from '@icancad/kernel';
import {
  applyCommand,
  createModel,
  createProject,
  featureBodyId,
  isoMetricProfile,
  type BooleanFeature,
  type PrimitiveFeature,
  type Project,
  type ThreadFeature,
} from '@icancad/model';
import { loadOcctNode } from '../../../packages/kernel/src/occt-node';
import { serializeProjectFile } from '../src/persistence/projectFile';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

const transform = (x = 0) => ({
  translation: [x, 0, 0] as [number, number, number],
  rotation: [0, 0, 0] as [number, number, number],
  scale: 1,
});

function cylinder(id: string, radius: number, height = 20, x = 0): PrimitiveFeature {
  return {
    id,
    name: id,
    suppressed: false,
    type: 'primitive',
    kind: 'cylinder',
    params: { radius, height },
    transform: transform(x),
  };
}

function box(id: string): PrimitiveFeature {
  return {
    id,
    name: id,
    suppressed: false,
    type: 'primitive',
    kind: 'box',
    params: { dx: 20, dy: 20, dz: 10 },
    transform: { ...transform(), translation: [-10, -10, 0] },
  };
}

function add(project: Project, feature: PrimitiveFeature | BooleanFeature | ThreadFeature) {
  let next = applyCommand(project, { type: 'feature/add', feature });
  if (feature.type !== 'boolean') {
    next = applyCommand(next, {
      type: 'body/add',
      body: { id: featureBodyId(feature.id), createdBy: feature.id },
    });
  }
  return next;
}

function thread(
  id: string,
  bodyId: string,
  faceName: string,
  external: boolean,
  mode: ThreadFeature['mode'],
  extra: Partial<ThreadFeature> = {},
): ThreadFeature {
  return {
    id,
    name: 'Thread',
    suppressed: false,
    type: 'thread',
    mode,
    hand: 'right',
    faceRefs: [
      {
        bodyId,
        name: faceName,
        normal: external ? [1, 0, 0] : [-1, 0, 0],
        origin: external ? [5, 0, 10] : [4.25, 0, 5],
      },
    ],
    profile: isoMetricProfile('M10x1.5', external),
    length: 10,
    secondLength: 0,
    through: true,
    offset: 0,
    inverted: false,
    ...extra,
  };
}

async function faceNames() {
  const engine = new KernelEngine(() => loadOcctNode());
  await engine.init();
  const sideName = (id: string, radius: number, height = 20) => {
    engine.makePrimitive({
      kind: 'cylinder',
      shapeId: `shape-${id}`,
      radius,
      height,
      name: id,
    });
    const mesh = engine.tessellate(`shape-${id}`);
    const faceId = mesh.faceCylinders?.findIndex((cylinder) => cylinder?.full && cylinder.external);
    if (faceId === undefined || faceId < 0) throw new Error(`no side for ${id}`);
    return mesh.faceNames![faceId]!;
  };
  const nutFace = (boxId: string, holeId: string, booleanId: string, radius: number) => {
    engine.makeBox({
      shapeId: `shape-${boxId}`,
      dx: 20,
      dy: 20,
      dz: 10,
      at: [-10, -10, 0],
    });
    engine.makePrimitive({
      kind: 'cylinder',
      shapeId: `shape-${holeId}`,
      radius,
      height: 10,
      at: [0, 0, 0],
      name: holeId,
    });
    engine.booleanAll({
      shapeId: `shape-${booleanId}`,
      name: booleanId,
      baseShapeId: `shape-${boxId}`,
      tools: [{ sourceShapeId: `shape-${holeId}`, matrix: IDENTITY }],
      op: 'cut',
      reown: true,
    });
    const mesh = engine.tessellate(`shape-${booleanId}`);
    const faceId = mesh.faceCylinders?.findIndex(
      (cylinder) => cylinder?.full && !cylinder.external,
    );
    if (faceId === undefined || faceId < 0) throw new Error(`no hole for ${booleanId}`);
    return mesh.faceNames![faceId]!;
  };
  return {
    boltCut: sideName('feat_bolt_cut', 5),
    boltOffset: sideName('feat_bolt_offset', 5),
    boltAdd: sideName('feat_bolt_add', 4.08),
    boltVariant: sideName('feat_bolt_variant', 5),
    boltLeft: sideName('feat_bolt_left', 5),
    nut: nutFace('feat_nut_box', 'feat_nut_hole', 'feat_nut_bool', 4.25),
    nutAdd: nutFace('feat_nut_add_box', 'feat_nut_add_hole', 'feat_nut_add_bool', 5),
  };
}

describe.runIf(process.env.GENERATE_THREAD_FIXTURE === '1')('thread test fixture', () => {
  it('writes the visual test project', async () => {
    const names = await faceNames();
    let project = createProject('Thread test models', 'Bolt cut');
    let active = project.activeSuperObjectId;

    const addModel = (name: string) => {
      const model = createModel(name);
      project = applyCommand(project, { type: 'model/add', model });
      active = model.id;
      project = applyCommand(project, { type: 'model/activate', modelId: model.id });
    };

    const bolt = cylinder('feat_bolt_cut', 5);
    project = add(project, bolt);
    project = add(
      project,
      thread('feat_bolt_cut_thread', featureBodyId(bolt.id), names.boltCut, true, 'cut'),
    );

    addModel('Bolt cut · offset −1 mm');
    const offset = cylinder('feat_bolt_offset', 5);
    project = add(project, offset);
    project = add(
      project,
      thread('feat_bolt_offset_thread', featureBodyId(offset.id), names.boltOffset, true, 'cut', {
        offset: -1,
        through: false,
        length: 15,
      }),
    );

    addModel('Bolt add');
    const addBolt = cylinder('feat_bolt_add', 4.08);
    project = add(project, addBolt);
    project = add(
      project,
      thread('feat_bolt_add_thread', featureBodyId(addBolt.id), names.boltAdd, true, 'add'),
    );

    addModel('Bolt inverted');
    const inverted = cylinder('feat_bolt_variant', 5);
    project = add(project, inverted);
    project = add(
      project,
      thread(
        'feat_bolt_variant_thread',
        featureBodyId(inverted.id),
        names.boltVariant,
        true,
        'cut',
        {
          inverted: true,
          through: false,
          length: 12,
        },
      ),
    );

    addModel('Bolt left hand');
    const left = cylinder('feat_bolt_left', 5);
    project = add(project, left);
    project = add(
      project,
      thread('feat_bolt_left_thread', featureBodyId(left.id), names.boltLeft, true, 'cut', {
        hand: 'left',
        through: false,
        length: 12,
      }),
    );

    addModel('Nut cut');
    const nutBox = box('feat_nut_box');
    const nutHole = cylinder('feat_nut_hole', 4.25, 10);
    project = add(project, nutBox);
    project = add(project, nutHole);
    const nutBoolean: BooleanFeature = {
      id: 'feat_nut_bool',
      name: 'Hole',
      suppressed: false,
      type: 'boolean',
      op: 'subtract',
      bodyIds: [featureBodyId(nutBox.id)],
      toolIds: [featureBodyId(nutHole.id)],
      keepTools: false,
    };
    project = applyCommand(project, { type: 'feature/add', feature: nutBoolean });
    project = add(
      project,
      thread('feat_nut_thread', featureBodyId(nutBox.id), names.nut, false, 'cut', {
        profile: isoMetricProfile('M10x1.5', false),
      }),
    );

    addModel('Nut add');
    const nutAddBox = box('feat_nut_add_box');
    const nutAddHole = cylinder('feat_nut_add_hole', 5, 10);
    project = add(project, nutAddBox);
    project = add(project, nutAddHole);
    const nutAddBoolean: BooleanFeature = {
      id: 'feat_nut_add_bool',
      name: 'Hole',
      suppressed: false,
      type: 'boolean',
      op: 'subtract',
      bodyIds: [featureBodyId(nutAddBox.id)],
      toolIds: [featureBodyId(nutAddHole.id)],
      keepTools: false,
    };
    project = applyCommand(project, { type: 'feature/add', feature: nutAddBoolean });
    project = add(
      project,
      thread('feat_nut_add_thread', featureBodyId(nutAddBox.id), names.nutAdd, false, 'add', {
        profile: isoMetricProfile('M10x1.5', false),
      }),
    );

    project = applyCommand(project, { type: 'model/activate', modelId: active });
    const firstModel = project.superObjects[0]!.id;
    project = applyCommand(project, { type: 'model/activate', modelId: firstModel });

    const directory = fileURLToPath(new URL('../../../test-models', import.meta.url));
    mkdirSync(directory, { recursive: true });
    const blob = serializeProjectFile(project);
    writeFileSync(
      fileURLToPath(new URL('../../../test-models/threads.icad', import.meta.url)),
      new Uint8Array(await blob.arrayBuffer()),
    );
    writeFileSync(
      fileURLToPath(new URL('../../../test-models/README.md', import.meta.url)),
      `# Thread test models

Open \`threads.icad\` in the app and step through the models.

- **Bolt cut** — external cut on Ø10, M10×1.5, full length.
- **Bolt cut · offset −1 mm** — the thread starts before the face.
- **Bolt add** — external rib grown from Ø8.16 to Ø10.
- **Bolt inverted** — the thread starts from the other end.
- **Bolt left hand** — the same profile wound the other way.
- **Nut cut** — internal groove in a Ø8.5 hole, major Ø10.
- **Nut add** — internal rib grown from a Ø10 hole to Ø8.16.

Check:
1. one solid per body;
2. no hanging pieces or thin films at the rims;
3. the thread starts cleanly at a face or chamfer with the negative offset;
4. the bolt and nut pairs have opposite material where they meet.
`,
    );
    expect(project.superObjects).toHaveLength(7);
  }, 180_000);
});
