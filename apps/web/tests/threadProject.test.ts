import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ThreadFeature } from '@icancad/model';
import { parseProjectFile } from '../src/persistence/projectFile';

describe('thread test project', () => {
  it('opens with a thread in every test model', () => {
    const data = readFileSync(
      fileURLToPath(new URL('../../../test-models/threads.icad', import.meta.url)),
    );
    const { project } = parseProjectFile(new Uint8Array(data));
    expect(project.schemaVersion).toBe(10);
    expect(project.superObjects).toHaveLength(7);
    for (const model of project.superObjects) {
      const thread = model.features.find(
        (feature): feature is ThreadFeature => feature.type === 'thread',
      );
      expect(thread, model.name).toBeTruthy();
      expect(thread!.faceRefs.length).toBeGreaterThan(0);
    }
  });
});
