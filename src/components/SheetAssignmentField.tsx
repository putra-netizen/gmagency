import React, { useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { dbSaveSheetAssignment } from '../lib/supabase';

const workerOptions = ['branden', 'rehhh', 'Rembo|| GM', 'Dana', 'bunga', 'Romo'];

interface Props {
  orderId: string;
  field: 'worker_id' | 'work_order';
  value?: string;
  disabled?: boolean;
  onSaved: (value: string) => void;
}

export function SheetAssignmentField({ orderId, field, value, disabled, onSaved }: Props) {
  const current = value?.trim() || '';
  const actual = /^(?:[-–—]+|null|none|undefined|n\/a|menunggu take)$/i.test(current) ? '' : current;
  const isNumber = field === 'work_order';
  const label = isNumber ? 'No Order' : 'Worker';
  const editable = !disabled;
  const [draft, setDraft] = useState<string | null>(null);
  const [original, setOriginal] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const canSave = Boolean(draft?.trim()) && (isNumber || workerOptions.includes(draft ?? ''));

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving || !draft || !canSave) return;
    setSaving(true);
    setError('');
    try {
      const confirmed = await dbSaveSheetAssignment(orderId, field, draft.trim(), original);
      onSaved(confirmed);
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan ke sheet.');
    } finally {
      setSaving(false);
    }
  }

  if (draft !== null && editable) {
    return (
      <form onSubmit={save} className="space-y-1 text-left">
        <div className="flex items-center gap-1">
          {isNumber ? (
            <input autoFocus aria-label={label} value={draft} onChange={e => setDraft(e.target.value)}
              disabled={saving} maxLength={100} required
              className="w-24 rounded border border-indigo-300 bg-white px-1.5 py-1 text-[10px] text-slate-900"/>
          ) : (
            <select autoFocus aria-label={label} value={draft} onChange={e => setDraft(e.target.value)}
              disabled={saving} required
              className="w-28 min-w-0 rounded border border-indigo-300 bg-white px-1.5 py-1 text-[10px] text-slate-900">
              <option value="" disabled>Pilih worker</option>
              {original && !workerOptions.includes(original) && <option value={original} disabled>{original}</option>}
              {workerOptions.map(worker => <option key={worker} value={worker}>{worker}</option>)}
            </select>
          )}
          <button aria-label={`Simpan ${label}`} type="submit" disabled={saving || !canSave} className="p-1 text-emerald-700 disabled:opacity-50">
            <Check className="h-3.5 w-3.5"/>
          </button>
          <button aria-label="Batal" type="button" disabled={saving} onClick={() => setDraft(null)} className="p-1 text-slate-500">
            <X className="h-3.5 w-3.5"/>
          </button>
        </div>
        {error && <p role="alert" className="max-w-40 whitespace-normal text-[10px] text-red-700">{error}</p>}
      </form>
    );
  }

  const display = actual || (isNumber ? 'Isi No Order' : 'Menunggu Take');
  const style = `inline-flex max-w-40 items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold ${
    actual ? 'border-slate-200 bg-slate-50 text-slate-800' : 'border-amber-200 bg-amber-50 text-amber-800'
  }`;
  return editable ? (
    <button type="button" className={style} aria-label={`Edit ${label}`}
      onClick={() => { setError(''); setOriginal(actual); setDraft(actual); }}>
      <span className="truncate">{display}</span><Pencil className="h-2.5 w-2.5 shrink-0"/>
    </button>
  ) : <span className={style}>{actual || (isNumber ? 'Belum tersinkron' : 'Menunggu Take')}</span>;
}
