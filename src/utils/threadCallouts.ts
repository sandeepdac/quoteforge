import { THREAD_CATALOG, threadFromCallout, type ThreadSpec } from './drilling';

/**
 * THREAD CALLOUTS: read the threads a drawing asks for from its text.
 *
 * A CAD solid carries a tapped hole as a plain cylinder at the tap-drill size,
 * so the thread itself is a drawing callout and nothing in the model names it.
 * This reads the callouts ("2X M4 x 0.7 - 6H  DEEP 8", "G1/4", "M3") out of a
 * drawing's text and offers them as threads to add. It never adds one itself:
 * the quoter confirms each, because a drawing repeats a callout across views and
 * a thread called out once may serve several holes.
 *
 * Only threads in the shop's thread catalogue can be costed. Others (imperial,
 * unlisted pitches) are returned as unsupported, with the reason, rather than
 * dropped, so the quoter sees what the drawing asked for.
 */

export interface ThreadCallout {
  /** The callout as the drawing wrote it. */
  text: string;
  /** Catalogue key when it can be costed, e.g. 'M4' or 'M3x0.5'. */
  designation?: string;
  count: number;
  depthMm?: number;
  supported: boolean;
  /** Why it cannot be costed, when it cannot. */
  reason?: string;
}

/** The tap-drill match used to find threads in the solid, mm. */
const TAP_DRILL_MATCH_MM = 0.04;

const num = (s: string) => String(Number(s));

// Coarse pitch is what a bare "M6" means; read it from the catalogue, not a copy.
const coarsePitch = (d: string): number | undefined => THREAD_CATALOG[`M${d}`]?.pitchMm;

/** Standard thread pitches never exceed about 2 mm below M12; a bigger number is a length. */
const looksLikePitch = (v: number) => v > 0 && v <= 2;

function depthAfter(rest: string): { depthMm?: number } {
  const m = rest.slice(0, 48).match(/(?:DEEP|DP|DEPTH|FULL\s*THD|THD\s*DEPTH|↧|⌵|▽|⌴|↓)\s*[:=.]?\s*(\d+(?:\.\d+)?)/i);
  return m ? { depthMm: Number(m[1]) } : {};
}

export function parseThreadCallouts(raw: string): ThreadCallout[] {
  const text = raw.replace(/[×✕]/g, 'x').replace(/[–—]/g, '-').replace(/\s+/g, ' ');
  const out: ThreadCallout[] = [];
  const seen = new Set<string>();
  const add = (c: ThreadCallout) => {
    const key = `${c.designation ?? c.text}|${c.count}|${c.depthMm ?? ''}`;
    if (seen.has(key)) return; // the same callout repeated across views
    seen.add(key);
    out.push(c);
  };

  // Metric: [2X] M4 [x 0.7] [-6H]. "M" must stand alone, so MAX, MM, MATERIAL never match.
  const metric = /(?<![A-Za-z0-9.])(?:(\d{1,3})\s?[xX]\s?)?M\s?(\d+(?:\.\d+)?)(?:\s?[xX]\s?(\d+(?:\.\d+)?))?(?:\s?-\s?\d[HhGg]\b)?/g;
  for (const m of text.matchAll(metric)) {
    const count = m[1] ? Number(m[1]) : 1;
    const d = num(m[2]);
    if (Number(d) < 0.8 || Number(d) > 64) continue; // not a thread size
    const after = text.slice((m.index ?? 0) + m[0].length);
    let pitch: number | undefined;
    let depth = depthAfter(after).depthMm;
    if (m[3] !== undefined) {
      const v = Number(m[3]);
      if (looksLikePitch(v)) pitch = v;
      else depth = depth ?? v; // "M3 x 6": a length, not a pitch
    }
    const shown = m[0].trim();
    const fineKey = pitch !== undefined ? `M${d}x${num(String(pitch))}` : undefined;
    const coarse = coarsePitch(d);
    let designation: string | undefined;
    if (fineKey && THREAD_CATALOG[fineKey]) designation = fineKey;
    else if (pitch === undefined && coarse !== undefined) designation = `M${d}`;
    else if (pitch !== undefined && coarse !== undefined && Math.abs(pitch - coarse) < 1e-9) designation = `M${d}`;

    if (designation) add({ text: shown, designation, count, depthMm: depth, supported: true });
    else add({
      text: shown, count, depthMm: depth, supported: false,
      reason: pitch !== undefined ? `M${d} x ${pitch} is not in the thread catalogue.` : `M${d} is not in the thread catalogue.`,
    });
  }

  // Pipe threads, written G1/4 or Rc 1/4.
  for (const m of text.matchAll(/(?<![A-Za-z0-9])(?:(\d{1,3})\s?[xX]\s?)?(Rc|G)\s?(\d\/\d)(?![\d/])/g)) {
    const key = `${m[2]}${m[3]}`;
    const after = text.slice((m.index ?? 0) + m[0].length);
    const count = m[1] ? Number(m[1]) : 1;
    const depthMm = depthAfter(after).depthMm;
    if (THREAD_CATALOG[key]) add({ text: m[0].trim(), designation: key, count, depthMm, supported: true });
    else add({ text: m[0].trim(), count, depthMm, supported: false, reason: `${key} is not in the thread catalogue.` });
  }

  // Imperial: recognised so it is shown, never costed.
  for (const m of text.matchAll(/(?<![A-Za-z0-9])(?:(\d{1,3})\s?[xX]\s?)?(#\d+|\d+(?:\/\d+)?)\s?-\s?(\d+)\s?(UNC|UNF|UNEF)\b/gi)) {
    add({ text: m[0].trim(), count: m[1] ? Number(m[1]) : 1, supported: false, reason: 'Imperial threads are not in the thread catalogue.' });
  }

  return out;
}

export interface CalloutMatch extends ThreadCallout {
  /** Holes of the model that sit at this thread's tap-drill size. */
  holesAtTapDrill: number;
  /** True when at least one hole in the model matches, so the callout agrees with the solid. */
  matchesModel: boolean;
}

/** Compare each callout with the holes the solid actually contains. */
export function matchCalloutsToHoles(
  callouts: ThreadCallout[],
  holes: Array<{ diameterMm: number; count: number }>,
): CalloutMatch[] {
  return callouts.map((c) => {
    const spec = c.designation ? THREAD_CATALOG[c.designation] : undefined;
    const holesAtTapDrill = spec
      ? holes.filter((h) => Math.abs(h.diameterMm - spec.tapDrillMm) <= TAP_DRILL_MATCH_MM).reduce((a, h) => a + h.count, 0)
      : 0;
    return { ...c, holesAtTapDrill, matchesModel: holesAtTapDrill > 0 };
  });
}

/** A callout as a costable thread; null when it is not in the catalogue. */
export function calloutToThread(c: ThreadCallout): ThreadSpec | null {
  return c.designation ? threadFromCallout(c.designation, c.depthMm ?? 0, c.count) : null;
}
