import type { MachiningCosts } from '../types';
import type { ExtractedCadAnalysis } from './cadAnalyzer';
import { MACHINE_CATALOG } from './machineSelection';

/**
 * CAM BRIEF: the estimate regrouped as a hand-off to whoever programs the job.
 *
 * It is a PLANNING sheet, not CAM. It says which machine and stock the quote
 * assumes, the order of operations, the tool each one uses, what the model
 * thinks each operation costs in seconds, and which features it found. It does
 * not generate toolpaths or G-code, and it carries no speeds or feeds: the
 * estimate holds a time and a rate per operation, not a posted cutting
 * condition, and putting one on a sheet would read as an approved parameter.
 *
 * Everything here is read from the machining plan and the analysis that already
 * exist; nothing is recomputed, so the brief always agrees with the quote.
 */

export interface CamBriefOp {
  /** 1-based order across the whole job. */
  seq: number;
  setup: number;
  name: string;
  tool: string;
  cuttingSec: number;
  idleSec: number;
  /** What the time was computed from, e.g. "0.8 cm³ removed @ 0.2 cm³/min". */
  driver: string;
}

export interface CamBriefSetup {
  index: number;
  name: string;
  orientation?: string;
  operations: CamBriefOp[];
}

export interface CamBriefTool {
  name: string;
  ops: number;
  seconds: number;
}

export interface CamBriefStationCheck {
  /** Distinct tools the job needs, counting every tool except the bar stop. */
  needed: number;
  /** Stations the machine holds, when we know it. */
  available?: number;
  /** Undefined when the machine's station count is not recorded. */
  ok?: boolean;
  message: string;
}

export interface CamBriefThread {
  /** As the drawing writes it: M6, M0.9x0.225, G1/4. */
  designation: string;
  count: number;
  depthMm: number;
  pitchMm: number;
  tapDrillMm: number;
}

export interface CamBrief {
  partName: string;
  material: string;
  quantity: number;
  machine?: { id: string; name: string };
  stock?: string;
  setups: CamBriefSetup[];
  tools: CamBriefTool[];
  stationCheck: CamBriefStationCheck;
  holes: Array<{ diameterMm: number; count: number }>;
  /** Threads on the part: detected, added by hand, or read from the drawing. */
  threads: CamBriefThread[];
  /** Tightest tolerance asked for, ± mm. */
  toleranceMm?: number;
  /** Surface finish the lathe has to leave, Ra in micrometres. */
  finish?: { generalRaUm?: number; sealingFaceRaUm?: number };
  notes: string[];
  totalCuttingSec: number;
  totalIdleSec: number;
}

/** A row in the tool list that is not a cutter, so it takes no station. */
const NOT_A_TOOL = /^(bar stop|bar feed)/i;

/**
 * Does the job's tool list fit the machine's stations? Counts distinct cutters,
 * not the bar stop. An unrecorded station count skips the check and says so.
 */
export function checkToolStations(tools: Array<{ name: string }>, available?: number): CamBriefStationCheck {
  const needed = tools.filter((t) => !NOT_A_TOOL.test(t.name)).length;
  if (available === undefined) {
    return { needed, message: `${needed} tool${needed === 1 ? '' : 's'} needed. The station count for this machine is not recorded, so it was not checked.` };
  }
  return needed <= available
    ? { needed, available, ok: true, message: `${needed} of ${available} tool stations used.` }
    : { needed, available, ok: false, message: `${needed} tools needed but the machine holds ${available}. Split the job, reuse a tool, or choose another machine.` };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function buildCamBrief(input: {
  costs: MachiningCosts | null | undefined;
  analysis?: ExtractedCadAnalysis;
  partName: string;
  materialName: string;
  quantity: number;
}): CamBrief | null {
  const plan = input.costs?.plan;
  if (!plan || plan.setups.length === 0) return null;

  let seq = 0;
  const setups: CamBriefSetup[] = plan.setups.map((s) => ({
    index: s.index,
    name: s.name,
    orientation: s.orientation,
    operations: s.operations.map((o) => {
      seq += 1;
      const cut = o.cuttingSeconds ?? o.seconds;
      const idle = o.idleSeconds ?? Math.max(0, o.seconds - cut);
      return { seq, setup: s.index, name: o.name, tool: o.tool, cuttingSec: r1(cut), idleSec: r1(idle), driver: o.driver };
    }),
  }));

  const ops = setups.flatMap((s) => s.operations);
  const rec = input.analysis?.machineRecommendation;
  const spec = rec ? MACHINE_CATALOG[rec.recommended] : undefined;

  const stationCheck = checkToolStations(plan.tools, spec?.toolStations);

  const stockBits: string[] = [];
  if (rec?.barDiameterMm) stockBits.push(`${rec.prismaticBar ? 'bar, own section' : 'round bar'} ⌀${rec.barDiameterMm} mm`);
  else if (rec?.stockForm) stockBits.push(String(rec.stockForm));
  if (input.costs?.stockVolumeCm3) stockBits.push(`${input.costs.stockVolumeCm3.toFixed(1)} cm³ stock`);

  const profile = input.analysis?.turningProfile ?? input.analysis?.milledProfile;
  const threads: CamBriefThread[] = ((profile?.threads ?? []) as Array<{ callout: string; count?: number; depthMm: number; pitchMm: number; tapDrillMm: number }>)
    .map((t) => ({ designation: t.callout, count: t.count ?? 1, depthMm: r1(t.depthMm), pitchMm: t.pitchMm, tapDrillMm: t.tapDrillMm }));
  const toleranceMm = profile?.tightestToleranceMm;
  const tp = input.analysis?.turningProfile;
  const finish = tp && (tp.surfaceFinishRaUm || tp.sealingFaceRaUm)
    ? { generalRaUm: tp.surfaceFinishRaUm, sealingFaceRaUm: tp.sealingFaceRaUm }
    : undefined;

  const notes: string[] = [];
  if (rec?.secondOpNote) notes.push(rec.secondOpNote);
  for (const w of plan.toolingWarnings ?? []) notes.push(w);
  if (input.analysis?.tolerances) notes.push(`Tolerances: ${input.analysis.tolerances}`);
  if (input.analysis?.finishCallout) notes.push(`Finish: ${input.analysis.finishCallout}`);
  notes.push('Times are estimates. This sheet carries no speeds, feeds or toolpaths: program and prove those in your CAM.');

  return {
    partName: input.partName,
    material: input.materialName,
    quantity: input.quantity,
    machine: rec ? { id: rec.recommended, name: rec.recommendedName } : undefined,
    stock: stockBits.length ? stockBits.join(' · ') : undefined,
    setups,
    tools: plan.tools.map((t) => ({ name: t.name, ops: t.ops, seconds: r1(t.seconds) })),
    stationCheck,
    threads, toleranceMm, finish,
    holes: (input.analysis?.holeDetails ?? []).filter((h) => h.count > 0).map((h) => ({ diameterMm: h.diameterMm, count: h.count })),
    notes,
    totalCuttingSec: r1(ops.reduce((a, o) => a + o.cuttingSec, 0)),
    totalIdleSec: r1(ops.reduce((a, o) => a + o.idleSec, 0)),
  };
}

const csvCell = (v: string | number | undefined): string => {
  const s = v === undefined ? '' : String(v);
  // A cell opening with = + - @ is read as a formula by a spreadsheet; the
  // names here come from files and tool imports, so neutralise them.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const row = (...cells: Array<string | number | undefined>) => cells.map(csvCell).join(',');

/** One CSV a programmer can open: header block, operations, tools, holes. */
export function camBriefToCsv(b: CamBrief): string {
  const lines: string[] = [];
  lines.push(row('Part', b.partName));
  lines.push(row('Material', b.material));
  lines.push(row('Quantity', b.quantity));
  if (b.machine) lines.push(row('Machine', b.machine.name));
  if (b.stock) lines.push(row('Stock', b.stock));
  lines.push(row('Tool stations', b.stationCheck.message));
  if (b.toleranceMm !== undefined) lines.push(row('Tightest tolerance +/- mm', b.toleranceMm));
  if (b.finish?.generalRaUm) lines.push(row('Surface finish Ra um', b.finish.generalRaUm));
  if (b.finish?.sealingFaceRaUm) lines.push(row('Sealing face Ra um', b.finish.sealingFaceRaUm));
  lines.push('');
  lines.push(row('Seq', 'Setup', 'Operation', 'Tool', 'Cutting s', 'Idle s', 'Driver'));
  for (const s of b.setups) for (const o of s.operations) lines.push(row(o.seq, s.name, o.name, o.tool, o.cuttingSec, o.idleSec, o.driver));
  lines.push(row('', '', 'Total', '', b.totalCuttingSec, b.totalIdleSec, ''));
  lines.push('');
  lines.push(row('Tool', 'Operations', 'Seconds'));
  for (const t of b.tools) lines.push(row(t.name, t.ops, t.seconds));
  if (b.threads.length) {
    lines.push('');
    lines.push(row('Thread', 'Count', 'Depth mm', 'Pitch mm', 'Tap drill mm'));
    for (const t of b.threads) lines.push(row(t.designation, t.count, t.depthMm, t.pitchMm, t.tapDrillMm));
  }
  if (b.holes.length) {
    lines.push('');
    lines.push(row('Hole diameter mm', 'Count'));
    for (const h of b.holes) lines.push(row(h.diameterMm, h.count));
  }
  lines.push('');
  for (const n of b.notes) lines.push(row('Note', n));
  return lines.join('\r\n');
}

/**
 * One row per operation and nothing else, the shape of a cycle sheet: it pastes
 * straight into a spreadsheet with no header block to strip.
 */
export function camBriefOperationsToCsv(b: CamBrief): string {
  const lines = [row('Setup', 'Seq', 'Operation', 'Tool', 'Cutting s', 'Idle s', 'Total s')];
  for (const s of b.setups) {
    for (const o of s.operations) lines.push(row(s.name, o.seq, o.name, o.tool, o.cuttingSec, o.idleSec, r1(o.cuttingSec + o.idleSec)));
  }
  return lines.join('\r\n');
}

const esc = (s: string | number | undefined) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A self-contained printable page (opened in a new window, printed from there). */
export function camBriefToHtml(b: CamBrief): string {
  const opRows = b.setups.map((s) =>
    `<tr class="setup"><td colspan="6">${esc(s.name)}${s.orientation ? ` · ${esc(s.orientation)}` : ''}</td></tr>` +
    s.operations.map((o) =>
      `<tr><td>${o.seq}</td><td>${esc(o.name)}</td><td>${esc(o.tool)}</td><td class="n">${o.cuttingSec}</td><td class="n">${o.idleSec}</td><td>${esc(o.driver)}</td></tr>`).join('')).join('');
  const toolRows = b.tools.map((t) => `<tr><td>${esc(t.name)}</td><td class="n">${t.ops}</td><td class="n">${t.seconds}</td></tr>`).join('');
  const holeRows = b.holes.map((h) => `<tr><td class="n">${h.diameterMm}</td><td class="n">${h.count}</td></tr>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>CAM brief ${esc(b.partName)}</title>
<style>body{font:13px/1.4 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0 0 4px}h2{font-size:13px;margin:18px 0 6px;text-transform:uppercase;letter-spacing:.06em}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eee}td.n{text-align:right}tr.setup td{background:#f4f4f4;font-weight:600}
.meta td{border:0;padding:1px 12px 1px 0}.warn{color:#a00;font-weight:600}.note{color:#444}</style></head><body>
<h1>CAM brief: ${esc(b.partName)}</h1>
<table class="meta"><tr><td>Material</td><td>${esc(b.material)}</td><td>Quantity</td><td>${esc(b.quantity)}</td></tr>
<tr><td>Machine</td><td>${esc(b.machine?.name ?? '')}</td><td>Stock</td><td>${esc(b.stock ?? '')}</td></tr></table>
<p class="${b.stationCheck.ok === false ? 'warn' : ''}">${esc(b.stationCheck.message)}</p>
${b.toleranceMm !== undefined || b.finish ? `<p>${b.toleranceMm !== undefined ? `Tightest tolerance ±${esc(b.toleranceMm)} mm. ` : ''}${b.finish?.generalRaUm ? `Surface finish Ra ${esc(b.finish.generalRaUm)} µm. ` : ''}${b.finish?.sealingFaceRaUm ? `Sealing face Ra ${esc(b.finish.sealingFaceRaUm)} µm.` : ''}</p>` : ''}
<h2>Operations</h2><table><tr><th>#</th><th>Operation</th><th>Tool</th><th>Cutting s</th><th>Idle s</th><th>Driver</th></tr>${opRows}
<tr><td colspan="3"><b>Total</b></td><td class="n"><b>${b.totalCuttingSec}</b></td><td class="n"><b>${b.totalIdleSec}</b></td><td></td></tr></table>
<h2>Tools</h2><table><tr><th>Tool</th><th>Operations</th><th>Seconds</th></tr>${toolRows}</table>
${b.threads.length ? `<h2>Threads</h2><table><tr><th>Thread</th><th>Count</th><th>Depth mm</th><th>Pitch mm</th><th>Tap drill mm</th></tr>${b.threads.map((t) => `<tr><td>${esc(t.designation)}</td><td class="n">${t.count}</td><td class="n">${t.depthMm}</td><td class="n">${t.pitchMm}</td><td class="n">${t.tapDrillMm}</td></tr>`).join('')}</table>` : ''}
${b.holes.length ? `<h2>Holes</h2><table><tr><th>Diameter mm</th><th>Count</th></tr>${holeRows}</table>` : ''}
<h2>Notes</h2>${b.notes.map((n) => `<p class="note">${esc(n)}</p>`).join('')}
</body></html>`;
}
