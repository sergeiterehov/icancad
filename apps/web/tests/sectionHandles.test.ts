import type { SectionPlane } from '@icancad/model';
import { describe, expect, it } from 'vitest';
import { sectionHandles } from '../src/quick/sectionHandles';

function plane(id: string, patch: Partial<SectionPlane> = {}): SectionPlane {
  return {
    id,
    name: id,
    origin: [0, 0, 0],
    normal: [0, 1, 0],
    offset: 0,
    visible: true,
    ...patch,
  };
}

const labels = { offsetLabel: 'Offset', rotateLabel: 'Rotate' };

function build(planes: SectionPlane[], expanded: string | null = null) {
  return sectionHandles({ planes, meshes: {}, expanded, ...labels });
}

describe('section handles', () => {
  it('keeps a resting grip on every visible section', () => {
    const handles = build([plane('a'), plane('b')]);
    expect(handles.map((handle) => handle.id)).toEqual(['section:a:hub', 'section:b:hub']);
    const hub = handles[0]!;
    expect(hub.kind).toBe('hub');
    expect(hub.hitPx).toBe(10);
    expect(hub.keepOpenPx).toBe(76);
  });

  it('draws the grips of the open section only', () => {
    const handles = build([plane('a'), plane('b')], 'a');
    expect(handles.map((handle) => handle.id)).toEqual([
      'section:a:hub',
      'section:a:offset',
      'section:a:rotate:0',
      'section:a:rotate:1',
      'section:b:hub',
    ]);
  });

  it('keeps the slide arrow pointing along the normal, at half its old length', () => {
    const arrow = build([plane('a')], 'a').find((handle) => handle.id.endsWith(':offset'))!;
    expect(arrow.keepDirection).toBe(true);
    expect(arrow.fixedLengthPx).toBe(36);
  });

  it('brings the rings in closer', () => {
    const rings = build([plane('a')], 'a').filter((handle) => handle.arc);
    expect(rings).toHaveLength(2);
    for (const ring of rings) expect(ring.arc?.radiusPx).toBe(76);
  });

  it('carries nothing for a hidden section', () => {
    expect(build([plane('a', { visible: false })], 'a')).toEqual([]);
  });
});
