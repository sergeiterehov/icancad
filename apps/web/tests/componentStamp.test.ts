import type { ResolvedFeature } from '@icancad/model';
import { describe, expect, it } from 'vitest';
import {
  changedComponentIds,
  firstComponentInstanceIndex,
} from '../src/kernel/componentStamp';
import type { ComponentSource } from '../src/stores/formulaStore';

function sources(entries: Record<string, [string, string[]]>): Record<string, ComponentSource> {
  return Object.fromEntries(
    Object.entries(entries).map(([id, [fingerprint, uses]]) => [id, { fingerprint, uses }]),
  );
}

describe('component stamp', () => {
  it('marks only the components whose fingerprint changed', () => {
    const previous = sources({ a: ['1', []], b: ['1', []] });
    const next = sources({ a: ['1', []], b: ['2', []] });
    expect([...changedComponentIds(next, previous)]).toEqual(['b']);
  });

  it('marks the components that use a changed one, all the way up', () => {
    const previous = sources({ base: ['1', []], middle: ['1', ['base']], top: ['1', ['middle']] });
    const next = sources({ base: ['2', []], middle: ['1', ['base']], top: ['1', ['middle']] });
    expect([...changedComponentIds(next, previous)].sort()).toEqual(['base', 'middle', 'top']);
  });

  it('leaves a user of an unchanged component alone', () => {
    const previous = sources({ a: ['1', []], b: ['1', ['a']], c: ['1', ['a']] });
    const next = sources({ a: ['1', []], b: ['2', ['a']], c: ['1', ['a']] });
    expect([...changedComponentIds(next, previous)]).toEqual(['b']);
  });

  it('counts a removed component as a change', () => {
    const previous = sources({ a: ['1', []], b: ['1', ['a']] });
    const next = sources({ b: ['1', ['a']] });
    expect([...changedComponentIds(next, previous)].sort()).toEqual(['a', 'b']);
  });

  it('treats the first resolution as a change of every component', () => {
    expect([...changedComponentIds(sources({ a: ['1', []] }), null)]).toEqual(['a']);
  });

  it('finds the first operation that inserts one of the components', () => {
    const features = [
      { id: 'f1', type: 'primitive' },
      { id: 'f2', type: 'component', componentId: 'other' },
      { id: 'f3', type: 'component', componentId: 'target' },
      { id: 'f4', type: 'component', componentId: 'target' },
    ] as unknown as ResolvedFeature[];
    expect(firstComponentInstanceIndex(features, new Set(['target']))).toBe(2);
    expect(firstComponentInstanceIndex(features, new Set(['missing']))).toBeNull();
    expect(firstComponentInstanceIndex(features, new Set())).toBeNull();
  });
});
