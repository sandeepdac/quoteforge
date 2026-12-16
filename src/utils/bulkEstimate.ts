import type { MachiningCosts, ShopSettings } from '../types';
import type { ExtractedCadAnalysis } from './cadAnalyzer';
import { resolveQuoteCosts } from './quoteCosts';
import { checkMachinability, type Severity } from './machinability';

/**
 * BULK ESTIMATE: one row per part, through the same pipeline a single quote uses.
 *
 * `resolveQuoteCosts` is the one place a price is made, so a part estimated here
 * and the same part quoted in the wizard cannot disagree. This file only reads
 * the result into a row and a CSV.
 */

export interface BulkMaterial {
  name: string;
  pricePerKg: number;
}

export interface BulkResult {
  machine: string;
  cuttingSec: number;
  idleSec: number;
  /** Per-part cycle time as the quote shows it, after the shop efficiency factor. */
  cycleSec: number;
  unitPrice: number;
  totalPrice: number;
  /** Worst machinability finding for the machine the quote assumes. */
  verdict: Severity;
  /** One line per finding that is not a pass, for the table and the CSV. */
  flags: string[];
}

/**
 * The row for one analysed part, or null when it is not machined work (sheet
 * metal and the like are priced by the wizard and are not claimed here).
 */
export function estimateRow(
  analysis: ExtractedCadAnalysis,
  material: BulkMaterial,
  quantity: number,
  settings: ShopSettings,
  margin: number,
): BulkResult | null {
  const machined = !!((analysis.isTurned && analysis.turningProfile) || (analysis.milledProfile && !analysis.isTurned));
  if (!machined) return null;

  const r = resolveQuoteCosts({
    cadAnalysis: { ...analysis, materialName: material.name },
    // Machined quotes price from the analysis; the all-parts comparison passes no
    // features either and matches the wizard to the penny (hinge 528.88).
    features: ((analysis as { features?: unknown }).features ?? {}) as never,
    materialName: material.name,
    materialPricePerKg: material.pricePerKg,
    quantity,
    isRush: false,
    margin,
    settings,
  } as never);

  const mc: MachiningCosts | undefined = r.machiningCosts;
  const ops = (mc?.plan?.setups ?? []).flatMap((s) => s.operations);
  const sum = (k: 'cuttingSeconds' | 'idleSeconds') => ops.reduce((a, o) => a + (o[k] ?? 0), 0);

  const report = checkMachinability({ analysis, costs: mc });
  const flags = (report?.findings ?? []).filter((f) => f.severity === 'warn' || f.severity === 'fail').map((f) => `${f.title}: ${f.detail}`);

  return {
    machine: analysis.machineRecommendation?.recommendedName ?? '',
    cuttingSec: Math.round(sum('cuttingSeconds')),
    idleSec: Math.round(sum('idleSeconds')),
    cycleSec: Math.round(mc?.cycleTimeSec ?? sum('cuttingSeconds') + sum('idleSeconds')),
    unitPrice: r.unitPrice,
    totalPrice: r.unitPrice * quantity,
    verdict: report?.verdict ?? 'ok',
    flags,
  };
}

const csvCell = (v: string | number): string => {
  const s = String(v);
  // Names come from uploaded files: stop a leading = + - @ being run as a formula.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export interface BulkCsvRow {
  fileName: string;
  material: string;
  quantity: number;
  result: BulkResult | null;
  note?: string;
}

export function bulkToCsv(rows: BulkCsvRow[], currency = ''): string {
  const head = ['File', 'Material', 'Quantity', 'Machine', 'Cutting s', 'Idle s', 'Cycle s', `Unit price ${currency}`.trim(), `Total ${currency}`.trim(), 'Machinability', 'Flags'];
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows) {
    const x = r.result;
    lines.push([
      r.fileName, r.material, r.quantity,
      x?.machine ?? '', x?.cuttingSec ?? '', x?.idleSec ?? '', x?.cycleSec ?? '',
      x ? x.unitPrice.toFixed(2) : '', x ? x.totalPrice.toFixed(2) : '',
      x?.verdict ?? '', x ? x.flags.join(' | ') : (r.note ?? ''),
    ].map(csvCell).join(','));
  }
  return lines.join('\r\n');
}
