import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { Upload, Download, Loader2, AlertTriangle, CheckCircle2, XCircle, Trash2 } from 'lucide-react';
import { useQuotes } from '../context/QuoteContext';
import { useSettings } from '../context/SettingsContext';
import { useMoney } from '../utils/useMoney';
import { analyzeCadFile, ExtractedCadAnalysis } from '../utils/cadAnalyzer';
import { solidFormatFor } from '../utils/occtLoader';
import { materialFamilyFor } from '../utils/materials';
import { estimateRow, bulkToCsv, BulkResult } from '../utils/bulkEstimate';

interface Row {
  id: number;
  fileName: string;
  status: 'queued' | 'analysing' | 'done' | 'error';
  error?: string;
  analysis?: ExtractedCadAnalysis;
  materialId: string;
  quantity: number;
}

const fmtSec = (s: number) => {
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
};

const VERDICT = {
  ok: { icon: <CheckCircle2 size={14} className="text-emerald-600" />, label: 'OK' },
  warn: { icon: <AlertTriangle size={14} className="text-amber-600" />, label: 'Check' },
  fail: { icon: <XCircle size={14} className="text-red-600" />, label: 'Does not fit' },
} as const;

/**
 * Bulk estimate: drop many STEP files, get one table of machine, cutting and idle
 * time, cycle and price, with the machinability verdict, and take it away as CSV.
 * Each row goes through the same pipeline as a single quote. Material and
 * quantity can be changed per row and the row reprices without re-reading the file.
 */
export default function BulkEstimatePage() {
  const { materials } = useQuotes();
  const { settings } = useSettings();
  const { symbol } = useMoney();
  const [rows, setRows] = useState<Row[]>([]);
  const [defaultMaterialId, setDefaultMaterialId] = useState<string>(materials[0]?.id ?? '');
  const [defaultQty, setDefaultQty] = useState(1);
  const nextId = useRef(1);
  const margin = settings.defaultMargin;

  const patch = useCallback((id: number, p: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r))), []);

  const onDrop = useCallback(async (files: File[]) => {
    const fresh: Row[] = files.map((f) => ({
      id: nextId.current++, fileName: f.name, status: 'queued', materialId: defaultMaterialId, quantity: defaultQty,
    }));
    setRows((rs) => [...rs, ...fresh]);
    // One at a time: each analysis calls the geometry service, which is the slow part.
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const row = fresh[i];
      patch(row.id, { status: 'analysing' });
      try {
        if (!solidFormatFor(file.name)) throw new Error('Only STEP, IGES and BREP solids can be estimated in bulk.');
        const analysis = await analyzeCadFile({ name: file.name, buffer: await file.arrayBuffer() }, { quantity: row.quantity, machines: settings.cnc?.machines });
        // Suggest the material the model named, by cutting-data family, as the wizard does.
        const fam = analysis.materialName ? materialFamilyFor(analysis.materialName) : undefined;
        const match = fam ? materials.find((m) => materialFamilyFor(m.name) === fam) : undefined;
        patch(row.id, { status: 'done', analysis, ...(match ? { materialId: match.id } : {}) });
      } catch (e) {
        patch(row.id, { status: 'error', error: e instanceof Error ? e.message : 'Analysis failed' });
      }
    }
  }, [defaultMaterialId, defaultQty, materials, patch, settings.cnc?.machines]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    multiple: true,
    accept: { 'model/step': ['.step', '.stp'], 'model/iges': ['.iges', '.igs'], 'application/octet-stream': ['.brep'] },
  } as never);

  const computed = useMemo(() => rows.map((r) => {
    const material = materials.find((m) => m.id === r.materialId) ?? materials[0];
    let result: BulkResult | null = null;
    let note: string | undefined;
    if (r.status === 'done' && r.analysis && material) {
      try {
        result = estimateRow(r.analysis, { name: material.name, pricePerKg: material.pricePerKg }, r.quantity, settings, margin);
        if (!result) note = 'Not machined work: quote it in the wizard.';
      } catch (e) {
        note = e instanceof Error ? e.message : 'Could not be priced';
      }
    }
    return { row: r, material, result, note };
  }), [rows, materials, settings, margin]);

  const total = computed.reduce((a, c) => a + (c.result?.totalPrice ?? 0), 0);

  const download = () => {
    const csv = bulkToCsv(computed.map((c) => ({
      fileName: c.row.fileName, material: c.material?.name ?? '', quantity: c.row.quantity,
      result: c.result, note: c.row.error ?? c.note,
    })), symbol);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'bulk-estimate.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Bulk estimate</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Drop several STEP files to see the machine, cycle time and price for each in one table. Each row is priced exactly as a single quote would be.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-4 bg-card border border-border rounded-xl p-4">
        <label className="text-xs font-semibold text-muted-foreground uppercase space-y-1">
          Default material
          <select aria-label="Default material" className="block w-60 bg-background border border-border rounded-md px-2 py-1.5 text-sm font-normal text-foreground normal-case"
            value={defaultMaterialId} onChange={(e) => setDefaultMaterialId(e.target.value)}>
            {materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-muted-foreground uppercase space-y-1">
          Default quantity
          <input aria-label="Default quantity" type="number" min={1} className="block w-28 bg-background border border-border rounded-md px-2 py-1.5 text-sm font-normal text-foreground"
            value={defaultQty} onChange={(e) => setDefaultQty(Math.max(1, Number(e.target.value) || 1))} />
        </label>
        <p className="text-[11px] text-muted-foreground pb-2">Applied to files you add next. Change any row afterwards.</p>
      </div>

      <div {...getRootProps()} className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${isDragActive ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent/30'}`}>
        <input {...getInputProps()} data-testid="bulk-input" />
        <Upload className="mx-auto mb-2 text-muted-foreground" size={22} />
        <p className="text-sm font-medium text-foreground">Drop STEP files here, or click to choose</p>
        <p className="text-xs text-muted-foreground mt-1">Solids only. Drawings (PDF) and sheet-metal parts are quoted in the wizard.</p>
      </div>

      {rows.length > 0 && (
        <div className="bg-card border border-border rounded-xl overflow-x-auto" data-testid="bulk-table">
          <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-3">
            <span className="text-sm font-semibold text-foreground">{rows.length} part{rows.length === 1 ? '' : 's'} · total {symbol}{total.toFixed(2)}</span>
            <div className="flex gap-2">
              <button onClick={download} className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md border border-border hover:bg-accent/40"><Download size={13} /> CSV</button>
              <button onClick={() => setRows([])} className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md border border-border hover:bg-accent/40"><Trash2 size={13} /> Clear</button>
            </div>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground border-b border-border">
                {['File', 'Material', 'Qty', 'Machine', 'Cutting', 'Idle', 'Cycle', 'Unit price', 'Machinability'].map((h) => <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {computed.map(({ row, result, note }) => (
                <tr key={row.id} className="align-top">
                  <td className="px-3 py-2 font-medium text-foreground max-w-[14rem] truncate" title={row.fileName}>{row.fileName}</td>
                  <td className="px-3 py-2">
                    <select aria-label={`Material for ${row.fileName}`} className="bg-background border border-border rounded-md px-1.5 py-1 text-xs" value={row.materialId} onChange={(e) => patch(row.id, { materialId: e.target.value })}>
                      {materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <input aria-label={`Quantity for ${row.fileName}`} type="number" min={1} className="w-16 bg-background border border-border rounded-md px-1.5 py-1 text-xs"
                      value={row.quantity} onChange={(e) => patch(row.id, { quantity: Math.max(1, Number(e.target.value) || 1) })} />
                  </td>
                  {row.status === 'queued' || row.status === 'analysing' ? (
                    <td colSpan={6} className="px-3 py-2 text-xs text-muted-foreground"><Loader2 size={13} className="inline animate-spin mr-1.5" />{row.status === 'queued' ? 'Waiting' : 'Reading the model'}</td>
                  ) : row.status === 'error' ? (
                    <td colSpan={6} className="px-3 py-2 text-xs text-red-600">{row.error}</td>
                  ) : !result ? (
                    <td colSpan={6} className="px-3 py-2 text-xs text-muted-foreground">{note}</td>
                  ) : (
                    <>
                      <td className="px-3 py-2 text-xs">{result.machine}</td>
                      <td className="px-3 py-2 text-xs tabular-nums">{fmtSec(result.cuttingSec)}</td>
                      <td className="px-3 py-2 text-xs tabular-nums">{fmtSec(result.idleSec)}</td>
                      <td className="px-3 py-2 text-xs tabular-nums">{fmtSec(result.cycleSec)}</td>
                      <td className="px-3 py-2 text-xs tabular-nums font-semibold">{symbol}{result.unitPrice.toFixed(2)}</td>
                      <td className="px-3 py-2 text-xs" title={result.flags.join('\n')}>
                        <span className="inline-flex items-center gap-1">{VERDICT[result.verdict].icon}{VERDICT[result.verdict].label}</span>
                        {result.flags.length > 0 && <span className="block text-[10px] text-muted-foreground max-w-[16rem]">{result.flags[0].split(':')[0]}{result.flags.length > 1 ? ` +${result.flags.length - 1}` : ''}</span>}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
