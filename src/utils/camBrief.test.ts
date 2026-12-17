import { describe, it, expect } from 'vitest';
import { buildCamBrief, camBriefToCsv, camBriefToHtml, camBriefOperationsToCsv } from './camBrief';
import { MACHINE_CATALOG } from './machineSelection';
import type { MachiningCosts } from '../types';

/** The smallest plan the builder reads: it never recomputes, only regroups. */
const costs = (tools: Array<{ name: string; ops: number; seconds: number }>): MachiningCosts => ({
  stockVolumeCm3: 0.8,
  plan: {
    setups: [{
      index: 1, name: 'Op 1', toolChanges: 2, seconds: 100, cost: 5,
      operations: [
        { name: 'Bar stop / feed', tool: 'Bar stop', seconds: 30, cuttingSeconds: 0, idleSeconds: 30, cost: 1, driver: '30 s', color: '#000' },
        { name: 'Roughing', tool: '3mm flat', seconds: 60, cuttingSeconds: 45, idleSeconds: 15, cost: 3, driver: '0.8 cm³ removed', color: '#000' },
        { name: '=EVIL()', tool: 'Drill, 2 mm "x"', seconds: 10, cuttingSeconds: 4, idleSeconds: 6, cost: 1, driver: 'a,b', color: '#000' },
      ],
    }],
    tools, totalSeconds: 100, totalCost: 5,
  },
} as unknown as MachiningCosts);

const analysis = (id: string) => ({
  machineRecommendation: { recommended: id, recommendedName: id, barDiameterMm: 8, stockForm: 'bar' },
  holeDetails: [{ diameterMm: 1, count: 2 }, { diameterMm: 3, count: 0 }],
  tolerances: '±0.05',
}) as never;

describe('CAM brief', () => {
  it('numbers operations across setups and splits cutting from idle', () => {
    const b = buildCamBrief({ costs: costs([{ name: 'Bar stop', ops: 1, seconds: 30 }, { name: '3mm flat', ops: 1, seconds: 60 }]), analysis: analysis('nl-2000'), partName: 'P', materialName: 'Brass', quantity: 5 })!;
    expect(b.setups[0].operations.map((o) => o.seq)).toEqual([1, 2, 3]);
    expect(b.totalCuttingSec).toBe(49);
    expect(b.totalIdleSec).toBe(51);
    expect(b.holes).toEqual([{ diameterMm: 1, count: 2 }]); // zero-count rows dropped
  });

  it('counts cutters but not the bar stop against the station limit', () => {
    const tools = [{ name: 'Bar stop', ops: 1, seconds: 30 }, ...Array.from({ length: 13 }, (_, i) => ({ name: `T${i}`, ops: 1, seconds: 1 }))];
    const over = buildCamBrief({ costs: costs(tools), analysis: analysis('nl-2000'), partName: 'P', materialName: 'M', quantity: 1 })!;
    expect(over.stationCheck.needed).toBe(13);
    expect(over.stationCheck.available).toBe(MACHINE_CATALOG['nl-2000'].toolStations);
    expect(over.stationCheck.ok).toBe(false);
    const fits = buildCamBrief({ costs: costs(tools.slice(0, 9)), analysis: analysis('nl-2000'), partName: 'P', materialName: 'M', quantity: 1 })!;
    expect(fits.stationCheck.ok).toBe(true);
  });

  it('skips the check, and says so, when the machine count is not recorded', () => {
    const id = Object.keys(MACHINE_CATALOG).find((k) => MACHINE_CATALOG[k as keyof typeof MACHINE_CATALOG].toolStations === undefined)!;
    const b = buildCamBrief({ costs: costs([{ name: 'T', ops: 1, seconds: 1 }]), analysis: analysis(id), partName: 'P', materialName: 'M', quantity: 1 })!;
    expect(b.stationCheck.ok).toBeUndefined();
    expect(b.stationCheck.message).toContain('not recorded');
  });

  it('returns nothing when there is no plan', () => {
    expect(buildCamBrief({ costs: null, partName: 'P', materialName: 'M', quantity: 1 })).toBeNull();
  });

  it('CSV quotes commas and quotes, and defuses formula cells', () => {
    const b = buildCamBrief({ costs: costs([{ name: 'T', ops: 1, seconds: 1 }]), analysis: analysis('nl-2000'), partName: 'P', materialName: 'M', quantity: 1 })!;
    const csv = camBriefToCsv(b);
    expect(csv).toContain("'=EVIL()");
    expect(csv).not.toMatch(/(^|,)=EVIL/m);
    expect(csv).toContain('"Drill, 2 mm ""x"""');
    expect(csv).toContain('"a,b"');
  });

  it('print page escapes markup from names', () => {
    const b = buildCamBrief({ costs: costs([{ name: 'T', ops: 1, seconds: 1 }]), analysis: analysis('nl-2000'), partName: '<script>x</script>', materialName: 'M', quantity: 1 })!;
    const html = camBriefToHtml(b);
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('records no speed or feed anywhere on the brief', () => {
    const b = buildCamBrief({ costs: costs([{ name: 'T', ops: 1, seconds: 1 }]), analysis: analysis('nl-2000'), partName: 'P', materialName: 'M', quantity: 1 })!;
    expect(JSON.stringify(b)).not.toMatch(/rpm|feedrate|mm\/min/i);
  });

  const withThreads = () => buildCamBrief({
    costs: costs([{ name: 'T', ops: 1, seconds: 1 }]),
    analysis: {
      machineRecommendation: { recommended: 'nl-2000', recommendedName: 'Mori', stockForm: 'bar' },
      turningProfile: {
        tightestToleranceMm: 0.05, surfaceFinishRaUm: 0.8, sealingFaceRaUm: 0.4,
        threads: [{ callout: 'G1/4', pitchMm: 1.337, tapDrillMm: 11.8, depthMm: 14, count: 2 }, { callout: 'M4', pitchMm: 0.7, tapDrillMm: 3.3, depthMm: 8 }],
      },
    } as never,
    partName: 'P', materialName: 'M', quantity: 1,
  })!;

  it('carries threads, tolerance and finish onto the brief', () => {
    const b = withThreads();
    expect(b.threads).toEqual([
      { designation: 'G1/4', count: 2, depthMm: 14, pitchMm: 1.337, tapDrillMm: 11.8 },
      { designation: 'M4', count: 1, depthMm: 8, pitchMm: 0.7, tapDrillMm: 3.3 },
    ]);
    expect(b.toleranceMm).toBe(0.05);
    expect(b.finish).toEqual({ generalRaUm: 0.8, sealingFaceRaUm: 0.4 });
  });

  it('writes them into the CSV and the print page', () => {
    const b = withThreads();
    const csv = camBriefToCsv(b);
    expect(csv).toContain('Tightest tolerance +/- mm,0.05');
    expect(csv).toContain('Surface finish Ra um,0.8');
    expect(csv).toContain('Thread,Count,Depth mm,Pitch mm,Tap drill mm');
    expect(csv).toContain('G1/4,2,14,1.337,11.8');
    const html = camBriefToHtml(b);
    expect(html).toContain('<h2>Threads</h2>');
    expect(html).toContain('Tightest tolerance ±0.05 mm');
  });

  it('leaves the thread block out when the part has none', () => {
    const b = buildCamBrief({ costs: costs([{ name: 'T', ops: 1, seconds: 1 }]), analysis: analysis('nl-2000'), partName: 'P', materialName: 'M', quantity: 1 })!;
    expect(b.threads).toEqual([]);
    expect(camBriefToCsv(b)).not.toContain('Thread,Count');
  });

  it('flat operations file is one header and one row per operation, no preamble', () => {
    const b = buildCamBrief({ costs: costs([{ name: 'T', ops: 1, seconds: 1 }]), analysis: analysis('nl-2000'), partName: 'P', materialName: 'M', quantity: 1 })!;
    const lines = camBriefOperationsToCsv(b).split('\r\n');
    expect(lines[0]).toBe('Setup,Seq,Operation,Tool,Cutting s,Idle s,Total s');
    expect(lines).toHaveLength(1 + 3);
    expect(lines[2]).toContain('Roughing,3mm flat,45,15,60');
    expect(camBriefOperationsToCsv(b)).toContain("'=EVIL()"); // formula cells defused here too
  });
});
