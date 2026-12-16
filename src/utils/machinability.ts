import type { MachiningCosts } from '../types';
import type { ExtractedCadAnalysis } from './cadAnalyzer';
import { MACHINE_CATALOG } from './machineSelection';
import { checkToolStations } from './camBrief';

/**
 * MACHINABILITY CHECK: can this part be made on the machine the quote assumes?
 *
 * Asked before the price is trusted, so a job that does not fit is caught at the
 * quote and not on the floor. Every check reads a limit already recorded on the
 * machine (bar capacity, chuck, length, accuracy, live tooling, tool stations) or
 * a result the analysis already produced; nothing here is a new threshold.
 *
 * Advisory: a "fail" says the model could not make this part on that machine as
 * quoted, not that the shop cannot make it. Where a limit is not recorded the
 * check is skipped and says so, rather than passing silently.
 */

export type Severity = 'ok' | 'warn' | 'fail';

/** A finding is one of those, or just information that never changes the verdict. */
export type FindingSeverity = Severity | 'info';

export interface MachinabilityFinding {
  key: 'fit' | 'tooling' | 'stations' | 'tolerance' | 'review';
  severity: FindingSeverity;
  title: string;
  detail: string;
}

export interface MachinabilityReport {
  /** The worst finding. */
  verdict: Severity;
  machine?: string;
  findings: MachinabilityFinding[];
  /** Machines the router found capable of this part, other than the chosen one. */
  alternatives: string[];
}

const RANK: Record<Severity, number> = { ok: 0, warn: 1, fail: 2 };

export function checkMachinability(input: {
  analysis?: ExtractedCadAnalysis;
  costs?: MachiningCosts | null;
}): MachinabilityReport | null {
  const rec = input.analysis?.machineRecommendation;
  if (!rec) return null;
  const spec = MACHINE_CATALOG[rec.recommended];
  const findings: MachinabilityFinding[] = [];

  // 1. Size and stock: the router's own verdict on the chosen machine.
  const candidate = rec.candidates?.find((c) => c.id === rec.recommended);
  if (candidate) {
    findings.push(candidate.capable
      ? { key: 'fit', severity: 'ok', title: 'Fits the machine', detail: candidate.reason }
      : { key: 'fit', severity: 'fail', title: 'Does not fit the machine', detail: candidate.reason });
  }

  // 2. Off-axis features need driven tools or a second operation.
  if (input.analysis?.crossFeatures && spec && !spec.liveTooling) {
    findings.push({
      key: 'tooling', severity: 'fail', title: 'Needs driven tools',
      detail: `${spec.name} has no live tooling, and this part has features off the turning axis. They need a second operation on a mill.`,
    });
  }

  // 3. Tool stations, where the manufacturer's count is recorded.
  const plan = input.costs?.plan;
  if (plan) {
    const st = checkToolStations(plan.tools, spec?.toolStations);
    if (st.ok === false) findings.push({ key: 'stations', severity: 'fail', title: 'Too many tools', detail: st.message });
    else if (st.ok === true) findings.push({ key: 'stations', severity: 'ok', title: 'Tools fit', detail: st.message });
    else findings.push({ key: 'stations', severity: 'info', title: 'Tool stations not checked', detail: st.message });
  }

  // 4. Tolerance against the best the machine holds.
  const tol = input.analysis?.turningProfile?.tightestToleranceMm ?? input.analysis?.milledProfile?.tightestToleranceMm;
  if (tol !== undefined && tol > 0 && spec?.accuracyMm !== undefined) {
    if (tol < spec.accuracyMm) {
      findings.push({
        key: 'tolerance', severity: 'fail', title: 'Tolerance is tighter than the machine holds',
        detail: `±${tol} mm asked; ${spec.name} holds ${spec.accuracyMm} mm at best. Plan a grinding or finishing step, or another machine.`,
      });
    } else if (tol < spec.accuracyMm * 2) {
      findings.push({
        key: 'tolerance', severity: 'warn', title: 'Tolerance is close to the machine limit',
        detail: `±${tol} mm asked against a ${spec.accuracyMm} mm best on ${spec.name}. Expect extra proving rounds and tight process control.`,
      });
    } else {
      findings.push({ key: 'tolerance', severity: 'ok', title: 'Tolerance within the machine', detail: `±${tol} mm against ${spec.accuracyMm} mm best.` });
    }
  }

  // 5. The analysis itself says its features were uncertain.
  if (input.analysis?.featuresNeedReview) {
    findings.push({
      key: 'review', severity: 'warn', title: 'Features need review',
      detail: 'The feature reader flagged this part as uncertain. Check the holes, threads and cross features against the drawing before sending the quote.',
    });
  }

  const verdict = findings.reduce<Severity>((v, f) => (f.severity !== 'info' && RANK[f.severity] > RANK[v] ? f.severity : v), 'ok');
  const alternatives = (rec.candidates ?? [])
    .filter((c) => c.capable && c.id !== rec.recommended)
    .map((c) => c.name);

  return { verdict, machine: rec.recommendedName, findings, alternatives };
}
