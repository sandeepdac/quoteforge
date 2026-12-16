import React from 'react';
import { ShieldCheck, AlertTriangle, XCircle, CheckCircle2, Info } from 'lucide-react';
import { MachinabilityReport, Severity, FindingSeverity } from '../../utils/machinability';

const ICON: Record<FindingSeverity, React.ReactNode> = {
  info: <Info size={13} className="text-muted-foreground shrink-0 mt-0.5" />,
  ok: <CheckCircle2 size={13} className="text-emerald-600 shrink-0 mt-0.5" />,
  warn: <AlertTriangle size={13} className="text-amber-600 shrink-0 mt-0.5" />,
  fail: <XCircle size={13} className="text-red-600 shrink-0 mt-0.5" />,
};

const HEADLINE: Record<Severity, string> = {
  ok: 'Can be made as quoted',
  warn: 'Can be made, check these first',
  fail: 'Does not fit as quoted',
};

/** Can this part be made on the machine the quote assumes? Advisory, from recorded limits. */
export default function MachinabilityPanel({ report }: { report: MachinabilityReport }) {
  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden" data-testid="machinability" data-verdict={report.verdict}>
      <div className="px-4 py-3 bg-muted/30 border-b border-border flex items-center gap-2">
        <ShieldCheck size={15} className="text-primary" />
        <h3 className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Machinability</h3>
        <span className="text-[11px] font-semibold text-foreground">{HEADLINE[report.verdict]}</span>
        {report.machine && <span className="text-[10px] text-muted-foreground ml-auto">{report.machine}</span>}
      </div>
      <ul className="px-4 py-3 space-y-1.5 text-[12px]">
        {report.findings.map((f) => (
          <li key={f.key} className="flex gap-2">
            {ICON[f.severity]}
            <span><span className="font-medium text-foreground">{f.title}.</span> <span className="text-muted-foreground">{f.detail}</span></span>
          </li>
        ))}
      </ul>
      {report.verdict === 'fail' && report.alternatives.length > 0 && (
        <p className="px-4 pb-3 text-[11px] text-muted-foreground">Other machines that could take it: {report.alternatives.join(', ')}.</p>
      )}
    </div>
  );
}
