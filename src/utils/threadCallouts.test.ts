import { describe, it, expect } from 'vitest';
import { parseThreadCallouts, matchCalloutsToHoles, calloutToThread } from './threadCallouts';
import { THREAD_CATALOG } from './drilling';

const one = (s: string) => parseThreadCallouts(s);

describe('thread callouts from drawing text', () => {
  it('reads a bare metric callout as the coarse thread', () => {
    const [c] = one('M6');
    expect(c).toMatchObject({ designation: 'M6', count: 1, supported: true });
  });

  it('reads count, pitch, tolerance class and depth', () => {
    const [c] = one('2X M4 x 0.7 - 6H DEEP 8');
    expect(c).toMatchObject({ designation: 'M4', count: 2, depthMm: 8, supported: true });
  });

  it('finds a fine thread in the catalogue by its pitch', () => {
    const [c] = one('M3 x 0.5');
    expect(THREAD_CATALOG[c.designation!].pitchMm).toBe(0.5); // the coarse pitch, listed under either key
    const [f] = one('M6 x 0.75');
    expect(f.designation).toBe('M6x0.75');
  });

  it('treats a number over 2 after x as a length, not a pitch', () => {
    const [c] = one('M3 x 6');
    expect(c).toMatchObject({ designation: 'M3', depthMm: 6, supported: true });
  });

  it('returns an unlisted pitch as unsupported, with the reason', () => {
    const [c] = one('M5 x 0.5');
    expect(c.supported).toBe(false);
    expect(c.reason).toContain('M5 x 0.5');
  });

  it('reads pipe threads and shows imperial without costing it', () => {
    expect(one('G1/4 DEEP 12')[0]).toMatchObject({ designation: 'G1/4', depthMm: 12, supported: true });
    expect(one('Rc 1/8')[0].designation).toBe('Rc1/8');
    expect(one('1/4-20 UNC')[0].supported).toBe(false);
  });

  it('ignores words and tolerances that only look like threads', () => {
    expect(one('MATERIAL: 316  MAX 0.05  MM  G7 +0.012  SECTION B-B  M-12 ')).toEqual([]);
    expect(one('M0.5')).toEqual([]); // under any thread size
  });

  it('keeps a callout repeated across views once, but not different counts', () => {
    expect(one('M4 ... M4 ... M4')).toHaveLength(1);
    expect(one('M4 ... 2X M4')).toHaveLength(2);
  });

  it('every parsed designation exists in the catalogue', () => {
    for (const c of one('M1.6 M2 M2.5 M3 M4 M5 M6 M8 M10 M12 M8x1 G1/8 Rc1/4')) {
      expect(THREAD_CATALOG[c.designation!], c.text).toBeDefined();
    }
  });

  it('matches callouts to holes at the tap-drill size', () => {
    const [m4, m6] = matchCalloutsToHoles(one('M4 M6'), [{ diameterMm: 3.3, count: 3 }, { diameterMm: 9, count: 1 }]);
    expect(m4).toMatchObject({ holesAtTapDrill: 3, matchesModel: true });
    expect(m6.matchesModel).toBe(false); // no 5.0 mm hole
  });

  it('makes a costable thread, defaulting the depth to twice the diameter', () => {
    expect(calloutToThread(one('M4')[0])).toMatchObject({ callout: 'M4', depthMm: 8, count: 1 });
    expect(calloutToThread(one('3X M4 DEEP 6')[0])).toMatchObject({ depthMm: 6, count: 3 });
    expect(calloutToThread(one('1/4-20 UNC')[0])).toBeNull();
  });
});
