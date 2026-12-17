import React from 'react';
import { ClipboardList, Download, Printer, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { CamBrief, camBriefToCsv, camBriefToHtml, camBriefOperationsToCsv } from '../../utils/camBrief';

interface Props {
  brief: CamBrief;
}

const fileSafe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'part';

/**
 * CAM assist: the plan as a hand-off to the programmer. A planning sheet only,
 * with the operation order, tools, a station check and the features found, as
 * a CSV to open or a page to print. No toolpaths and no speeds or feeds.
 */
export default function CamBriefPanel({ brief }: Props) {
  const save = (csv: string, name: string) => {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };
  const download = () => save(camBriefToCsv(brief), `cam-brief-${fileSafe(brief.partName)}.csv`);
  const downloadOps = () => save(camBriefOperationsToCsv(brief), `operations-${fileSafe(brief.partName)}.csv`);
  const print = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(camBriefToHtml(brief));
    w.document.close();
    w.focus();
    w.print();
  };
  const ops = brief.setups.reduce((n, s) => n + s.operations.length, 0);
  const station = brief.stationCheck;

  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden" data-testid="cam-brief">
      <div className="px-4 py-3 bg-muted/30 border-b border-border flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <ClipboardList size={15} className="text-primary" />
          <h3 className="text-xs font-bold uppercase tracking-widest text-muted-foreground">CAM brief</h3>
          <span className="text-[10px] text-muted-foreground">{ops} operations · {brief.tools.length} tools</span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={download} className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md border border-border hover:bg-accent/40">
            <Download size={13} /> CSV
          </button>
          <button onClick={downloadOps} title="One row per operation, laid out like a cycle sheet" className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md border border-border hover:bg-accent/40">
            <Download size={13} /> Operations
          </button>
          <button onClick={print} className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md border border-border hover:bg-accent/40">
            <Printer size={13} /> Print
          </button>
        </div>
      </div>

      <div className="px-4 py-3 text-[12px] space-y-3">
        <p className="text-muted-foreground">
          {brief.machine ? <><strong className="text-foreground">{brief.machine.name}</strong>{brief.stock ? ` · ${brief.stock}` : ''}</> : 'Machine not chosen'}
        </p>

        <p className={`flex items-start gap-1.5 ${station.ok === false ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground'}`}>
          {station.ok === false
            ? <AlertTriangle size={13} className="shrink-0 mt-0.5" />
            : station.ok ? <CheckCircle2 size={13} className="shrink-0 mt-0.5 text-emerald-600" /> : null}
          <span data-testid="cam-brief-stations">{station.message}</span>
        </p>

        <div className="space-y-2">
          {brief.setups.map((s) => (
            <div key={s.index}>
              <div className="font-semibold text-foreground">{s.name}</div>
              <ol className="mt-1 space-y-0.5">
                {s.operations.map((o) => (
                  <li key={o.seq} className="flex gap-2 text-[11px]">
                    <span className="w-5 text-right text-muted-foreground tabular-nums shrink-0">{o.seq}</span>
                    <span className="flex-1 min-w-0"><span className="text-foreground">{o.name}</span> <span className="text-muted-foreground">· {o.tool}</span></span>
                    <span className="text-muted-foreground tabular-nums shrink-0">{o.cuttingSec}s cut · {o.idleSec}s idle</span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>

        {brief.threads.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            <span className="font-semibold text-foreground">Threads:</span>{' '}
            {brief.threads.map((t) => `${t.count} × ${t.designation} (${t.depthMm} mm deep)`).join(', ')}
          </p>
        )}

        {brief.holes.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            <span className="font-semibold text-foreground">Holes:</span>{' '}
            {brief.holes.map((h) => `${h.count} × ⌀${h.diameterMm}`).join(', ')}
          </p>
        )}

        <p className="text-[10px] text-muted-foreground">
          Planning sheet only: times are estimates, and speeds, feeds and toolpaths are left to your CAM.
        </p>
      </div>
    </div>
  );
}
