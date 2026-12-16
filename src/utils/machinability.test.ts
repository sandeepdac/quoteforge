import { describe, it, expect } from 'vitest';
import { checkMachinability } from './machinability';
import { MACHINE_CATALOG } from './machineSelection';
import type { MachiningCosts } from '../types';

const plan = (n: number) => ({ plan: { tools: Array.from({ length: n }, (_, i) => ({ name: `T${i}`, ops: 1, seconds: 1 })), setups: [], totalSeconds: 0, totalCost: 0 } }) as unknown as MachiningCosts;

const analysis = (over: Record<string, unknown> = {}, id = 'nl-2000', capable = true) => ({
  machineRecommendation: {
    recommended: id, recommendedName: MACHINE_CATALOG[id as keyof typeof MACHINE_CATALOG].name,
    candidates: [
      { id, name: 'chosen', capable, reason: capable ? 'Bar fits.' : 'Too long for this machine.' },
      { id: 'star-sr32', name: 'Star SR-32', capable: true, reason: 'ok' },
    ],
  },
  ...over,
}) as never;

describe('machinability check', () => {
  it('passes a part that fits, within the tool stations and tolerance', () => {
    const r = checkMachinability({ analysis: analysis({ turningProfile: { tightestToleranceMm: 0.05 } }), costs: plan(5) })!;
    expect(r.verdict).toBe('ok');
    expect(r.findings.map((f) => f.key)).toEqual(['fit', 'stations', 'tolerance']);
  });

  it('fails a part the router says does not fit, and names the other machines', () => {
    const r = checkMachinability({ analysis: analysis({}, 'nl-2000', false), costs: plan(3) })!;
    expect(r.verdict).toBe('fail');
    expect(r.alternatives).toEqual(['Star SR-32']);
  });

  it('fails when the job needs more tools than the recorded stations', () => {
    const r = checkMachinability({ analysis: analysis(), costs: plan(13) })!;
    expect(r.findings.find((f) => f.key === 'stations')!.severity).toBe('fail');
  });

  it('reports, but does not pass or fail, when the station count is not recorded', () => {
    const id = Object.keys(MACHINE_CATALOG).find((k) => MACHINE_CATALOG[k as keyof typeof MACHINE_CATALOG].toolStations === undefined)!;
    const r = checkMachinability({ analysis: analysis({}, id), costs: plan(3) })!;
    expect(r.findings.find((f) => f.key === 'stations')!.severity).toBe('info');
    expect(r.verdict).toBe('ok'); // not knowing a limit does not make the part a problem
  });

  it('grades tolerance against the machine accuracy', () => {
    const acc = MACHINE_CATALOG['nl-2000'].accuracyMm!;
    const sev = (tol: number) => checkMachinability({ analysis: analysis({ turningProfile: { tightestToleranceMm: tol } }), costs: plan(3) })!
      .findings.find((f) => f.key === 'tolerance')!.severity;
    expect(sev(acc / 2)).toBe('fail');
    expect(sev(acc * 1.5)).toBe('warn');
    expect(sev(acc * 5)).toBe('ok');
  });

  it('fails off-axis features on a machine without driven tools', () => {
    const r = checkMachinability({ analysis: analysis({ crossFeatures: true }, 'hi-turner'), costs: plan(3) })!;
    expect(r.findings.find((f) => f.key === 'tooling')!.severity).toBe('fail');
  });

  it('flags features that need review, and returns nothing without a machine', () => {
    expect(checkMachinability({ analysis: analysis({ featuresNeedReview: true }), costs: plan(3) })!.verdict).toBe('warn');
    expect(checkMachinability({ analysis: {} as never, costs: plan(3) })).toBeNull();
  });
});
