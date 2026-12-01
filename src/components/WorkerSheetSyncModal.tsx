import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  RefreshCw,
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Loader2,
  Eye,
  Users,
  PlusCircle,
} from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from '../utils/toast';
import { getAuthHeaders } from '../lib/auth';
import { clearSupabaseCache } from '../lib/supabase';

interface WorkerSheetSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

interface WorkerSyncMatchedItem {
  sheetTab: string;
  rowNumber: number;
  sheetOrderNo: string;
  wibDate: string | null;
  storeName: string;
  buyerName: string;
  targetLink: string;
  quantity: number;
  sheetWorker: string;
  matchedOrderId: string;
  previousWorker: string;
  nextWorker: string;
  workOrderUpdated: string | null;
  status: 'UPDATED' | 'CREATED' | 'ALREADY_SYNCED' | 'WAITING_TAKE' | 'AMBIGUOUS' | 'FAILED_UPDATE';
  matchReason: string;
  error?: string;
}

interface WorkerSyncResponse {
  success: boolean;
  dryRun: boolean;
  minWibDate: string;
  autoCreateMissing?: boolean;
  autoCreateMinWibDate?: string;
  tabsRead: string[];
  totalSheetRows: number;
  filteredOutOldRows: number;
  matchedCount: number;
  updatedWorkersCount: number;
  updatedWorkOrdersCount: number;
  createdOrdersCount: number;
  waitingTakeCount: number;
  alreadySyncedCount: number;
  ambiguousCount: number;
  unmatchedCount: number;
  failedCount: number;
  matchedItems: WorkerSyncMatchedItem[];
  unmatchedItems: Array<{
    sheetTab: string;
    rowNumber: number;
    sheetOrderNo: string;
    wibDate: string | null;
    storeName: string;
    buyerName: string;
    targetLink: string;
    quantity: number;
    sheetWorker: string;
    reason: string;
  }>;
  error?: string;
}

const LOCAL_STORAGE_KEY = 'gm_worker_bot_sheet_url';

export function WorkerSheetSyncModal({ isOpen, onClose, onSuccess }: WorkerSheetSyncModalProps) {
  const [sourceType, setSourceType] = useState<'sheet_url' | 'csv'>('sheet_url');
  const [sheetUrl, setSheetUrl] = useState(() => localStorage.getItem(LOCAL_STORAGE_KEY) || '');
  const [tabName, setTabName] = useState<'BOT_BOTH' | 'REPORT ALL SOSMED' | 'JASA SPAM WHATSAPP'>('BOT_BOTH');
  const [minWibDate, setMinWibDate] = useState('');
  const [autoCreateMissing, setAutoCreateMissing] = useState(true);
  const [autoCreateMinWibDate, setAutoCreateMinWibDate] = useState('2026-12-01');
  const [sosmedCsvText, setSosmedCsvText] = useState('');
  const [spamWaCsvText, setSpamWaCsvText] = useState('');
  const [sosmedFileName, setSosmedFileName] = useState('');
  const [spamWaFileName, setSpamWaFileName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<WorkerSyncResponse | null>(null);

  const sosmedInputRef = useRef<HTMLInputElement>(null);
  const spamWaInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    fetch('/api/settings/worker-sheet', { headers: { ...getAuthHeaders() } })
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (cfg?.sheetUrl) {
          setSheetUrl((prev) => prev || cfg.sheetUrl);
          localStorage.setItem(LOCAL_STORAGE_KEY, cfg.sheetUrl);
        }
        if (typeof cfg?.minWibDate === 'string') {
          setMinWibDate(cfg.minWibDate);
        }
        if (cfg?.autoCreateMissing !== undefined) {
          setAutoCreateMissing(Boolean(cfg.autoCreateMissing));
        }
        if (typeof cfg?.autoCreateMinWibDate === 'string') {
          setAutoCreateMinWibDate(cfg.autoCreateMinWibDate);
        }
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const handleUploadFile = (target: 'sosmed' | 'spam_wa', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = String(ev.target?.result || '');
      if (target === 'sosmed') {
        setSosmedCsvText(content);
        setSosmedFileName(file.name);
      } else {
        setSpamWaCsvText(content);
        setSpamWaFileName(file.name);
      }
      setResult(null);
    };
    reader.readAsText(file);
  };

  const runSync = async (dryRun: boolean) => {
    if (sourceType === 'sheet_url' && !sheetUrl.trim()) {
      toast.error('Masukkan URL Google Spreadsheet bot (yang berisi tab REPORT ALL SOSMED & JASA SPAM WHATSAPP).');
      return;
    }
    if (sourceType === 'csv' && !sosmedCsvText.trim() && !spamWaCsvText.trim()) {
      toast.error('Upload atau paste minimal satu tab CSV (REPORT ALL SOSMED atau JASA SPAM WHATSAPP).');
      return;
    }

    if (sourceType === 'sheet_url' && sheetUrl.trim()) {
      localStorage.setItem(LOCAL_STORAGE_KEY, sheetUrl.trim());
    }

    setIsLoading(true);
    try {
      const res = await fetch('/api/shopee_orders/sync-workers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          sourceType,
          sheetUrl: sourceType === 'sheet_url' ? sheetUrl.trim() : undefined,
          tabName,
          sosmedCsvText: sourceType === 'csv' ? sosmedCsvText : undefined,
          spamWaCsvText: sourceType === 'csv' ? spamWaCsvText : undefined,
          minWibDate: minWibDate.trim(),
          autoCreateMissing,
          autoCreateMinWibDate: autoCreateMinWibDate.trim(),
          dryRun,
          saveConfig: sourceType === 'sheet_url',
        }),
      });

      const data: WorkerSyncResponse = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Gagal menyinkronkan worker dari sheet.');
      }

      setResult(data);
      if (dryRun) {
        toast.success(
          `Pratinjau selesai: ${data.matchedCount} cocok, ${data.createdOrdersCount || 0} pesanan baru dari sheet siap ditulis.`
        );
      } else {
        toast.success(
          `Sinkronisasi selesai: ${data.updatedWorkersCount} worker diperbarui, ${data.createdOrdersCount || 0} pesanan baru ditulis ke Web GM, ${data.waitingTakeCount} menunggu take.`
        );
        if (
          data.updatedWorkersCount > 0 ||
          data.updatedWorkOrdersCount > 0 ||
          (data.createdOrdersCount || 0) > 0
        ) {
          clearSupabaseCache('shopee_orders');
          clearSupabaseCache('shopee-orders');
          onSuccess();
        }
      }
    } catch (err: any) {
      toast.error(err?.message || 'Gagal memproses sinkronisasi worker.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-sm overflow-y-auto">
      <motion.div
        initial={{ scale: 0.97, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.97, opacity: 0 }}
        className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden my-auto"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/80 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-200/70 flex items-center justify-center shrink-0">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black text-slate-900 tracking-tight">
                Sync Worker dari Sheet WA &amp; Sosmed
              </h2>
              <p className="text-[11px] text-slate-500 font-medium">
                Membaca kolom <span className="font-bold text-slate-700">Worker</span> &amp;{' '}
                <span className="font-bold text-slate-700">No Order</span> dari tab{' '}
                <code className="bg-slate-100 px-1 rounded">REPORT ALL SOSMED</code> &amp;{' '}
                <code className="bg-slate-100 px-1 rounded">JASA SPAM WHATSAPP</code>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1">
          {/* Source Switcher + Filter Date */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSourceType('sheet_url');
                  setResult(null);
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                  sourceType === 'sheet_url'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Google Sheets URL</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSourceType('csv');
                  setResult(null);
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                  sourceType === 'csv'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Upload / Paste CSV 2 Tab</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="font-bold text-slate-500 text-[11px] uppercase">Mulai Tanggal Match:</label>
              <input
                type="date"
                value={minWibDate}
                onChange={(e) => {
                  setMinWibDate(e.target.value);
                  setResult(null);
                }}
                title="Kosongkan agar mencocokkan semua data termasuk data lama"
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-mono text-slate-800 outline-none focus:border-indigo-500"
              />
              {minWibDate && (
                <button
                  type="button"
                  onClick={() => {
                    setMinWibDate('');
                    setResult(null);
                  }}
                  className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 px-2 py-1 rounded-lg bg-indigo-50 cursor-pointer"
                >
                  Semua (Data Lama)
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/80 border border-slate-200/80 rounded-2xl px-3.5 py-2.5 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={autoCreateMissing}
                onChange={(e) => {
                  setAutoCreateMissing(e.target.checked);
                  setResult(null);
                }}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Tulis otomatis pesanan dari Sheet ke Web GM jika belum diinput di Web GM</span>
            </label>
            {autoCreateMissing && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-slate-500">Mulai Tgl Auto-Input:</span>
                <input
                  type="date"
                  value={autoCreateMinWibDate}
                  onChange={(e) => {
                    setAutoCreateMinWibDate(e.target.value);
                    setResult(null);
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-2 py-1 text-[11px] font-mono text-slate-800 outline-none focus:border-indigo-500"
                />
              </div>
            )}
          </div>

          {sourceType === 'sheet_url' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <input
                  type="text"
                  value={sheetUrl}
                  onChange={(e) => {
                    setSheetUrl(e.target.value);
                    setResult(null);
                  }}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="sm:col-span-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-mono text-slate-800 outline-none focus:border-indigo-500"
                />
                <select
                  value={tabName}
                  onChange={(e) => setTabName(e.target.value as any)}
                  className="rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-bold text-slate-700 bg-white outline-none focus:border-indigo-500 cursor-pointer"
                >
                  <option value="BOT_BOTH">Kedua Tab (Sosmed + WA)</option>
                  <option value="REPORT ALL SOSMED">REPORT ALL SOSMED</option>
                  <option value="JASA SPAM WHATSAPP">JASA SPAM WHATSAPP</option>
                </select>
              </div>
              <p className="text-[11px] text-slate-500">
                Pastikan Spreadsheet disetel ke Pelihat Publik (Viewer) atau gunakan Apps Script Webhook untuk update otomatis setiap worker take di grup WA.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2 p-3.5 rounded-2xl border border-slate-200 bg-slate-50/60">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-slate-800 uppercase">Tab REPORT ALL SOSMED</span>
                  <button
                    type="button"
                    onClick={() => sosmedInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-indigo-400 text-[11px] font-bold text-indigo-600 cursor-pointer"
                  >
                    {sosmedFileName ? `File: ${sosmedFileName}` : 'Upload CSV'}
                  </button>
                  <input
                    ref={sosmedInputRef}
                    type="file"
                    accept=".csv,.tsv,.txt"
                    onChange={(e) => handleUploadFile('sosmed', e)}
                    className="hidden"
                  />
                </div>
                <textarea
                  rows={4}
                  value={sosmedCsvText}
                  onChange={(e) => {
                    setSosmedCsvText(e.target.value);
                    setResult(null);
                  }}
                  placeholder="Tanggal,No Order,Nama Toko,Nama Klien,LINK Target,SPAM,Order,Worker,Admin..."
                  className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-[11px] font-mono outline-none focus:border-indigo-500"
                />
              </div>

              <div className="space-y-2 p-3.5 rounded-2xl border border-slate-200 bg-slate-50/60">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-slate-800 uppercase">Tab JASA SPAM WHATSAPP</span>
                  <button
                    type="button"
                    onClick={() => spamWaInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-emerald-400 text-[11px] font-bold text-emerald-600 cursor-pointer"
                  >
                    {spamWaFileName ? `File: ${spamWaFileName}` : 'Upload CSV'}
                  </button>
                  <input
                    ref={spamWaInputRef}
                    type="file"
                    accept=".csv,.tsv,.txt"
                    onChange={(e) => handleUploadFile('spam_wa', e)}
                    className="hidden"
                  />
                </div>
                <textarea
                  rows={4}
                  value={spamWaCsvText}
                  onChange={(e) => {
                    setSpamWaCsvText(e.target.value);
                    setResult(null);
                  }}
                  placeholder="Tanggal,No Order,Nama Toko,Nama Klien,No Target,SPAM,Order,Worker,Admin..."
                  className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-[11px] font-mono outline-none focus:border-emerald-500"
                />
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={isLoading}
              onClick={() => runSync(true)}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
              <span>Pratinjau Kecocokan</span>
            </button>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => runSync(false)}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm"
            >
              {isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              <span>Terapkan Sync Worker</span>
            </button>
          </div>

          {/* Results Summary & Table */}
          {result && (
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-center">
                <div className="p-2.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold text-slate-500 uppercase">Baris Dibaca</div>
                  <div className="text-base font-black text-slate-900 font-mono">
                    {result.matchedCount + (result.createdOrdersCount || 0) + result.unmatchedCount}
                  </div>
                </div>
                <div className="p-2.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                  <div className="text-[10px] font-bold text-emerald-700 uppercase">
                    {result.dryRun ? 'Siap Update Worker' : 'Worker Terupdate'}
                  </div>
                  <div className="text-base font-black text-emerald-800 font-mono">{result.updatedWorkersCount}</div>
                </div>
                <div className="p-2.5 rounded-2xl bg-indigo-50 border border-indigo-200">
                  <div className="text-[10px] font-bold text-indigo-700 uppercase">
                    {result.dryRun ? 'Siap Tulis ke Web' : 'Ditulis ke Web GM'}
                  </div>
                  <div className="text-base font-black text-indigo-800 font-mono">{result.createdOrdersCount || 0}</div>
                </div>
                <div className="p-2.5 rounded-2xl bg-amber-50 border border-amber-200">
                  <div className="text-[10px] font-bold text-amber-700 uppercase">Menunggu Take WA</div>
                  <div className="text-base font-black text-amber-800 font-mono">{result.waitingTakeCount}</div>
                </div>
                <div className="p-2.5 rounded-2xl bg-sky-50 border border-sky-200">
                  <div className="text-[10px] font-bold text-sky-700 uppercase">Sudah Sinkron</div>
                  <div className="text-base font-black text-sky-800 font-mono">{result.alreadySyncedCount}</div>
                </div>
                <div className="p-2.5 rounded-2xl bg-rose-50 border border-rose-200">
                  <div className="text-[10px] font-bold text-rose-700 uppercase">Belum Cocok</div>
                  <div className="text-base font-black text-rose-800 font-mono">{result.unmatchedCount}</div>
                </div>
              </div>

              {result.matchedItems.length > 0 && (
                <div className="border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="max-h-64 overflow-y-auto">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-bold sticky top-0">
                        <tr>
                          <th className="px-3 py-2">Tab / No Order</th>
                          <th className="px-3 py-2">Toko / Klien</th>
                          <th className="px-3 py-2">Qty</th>
                          <th className="px-3 py-2">Worker Sheet</th>
                          <th className="px-3 py-2">Order ID Supabase</th>
                          <th className="px-3 py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {result.matchedItems.map((item, idx) => (
                          <tr key={`${item.sheetTab}-${item.rowNumber}-${idx}`} className="hover:bg-slate-50/50">
                            <td className="px-3 py-2 font-mono">
                              <span className="font-bold text-slate-900 block">{item.sheetOrderNo || '-'}</span>
                              <span className="text-[10px] text-slate-400">{item.sheetTab}</span>
                            </td>
                            <td className="px-3 py-2">
                              <span className="font-bold text-slate-800">{item.storeName || '-'}</span>
                              <span className="text-slate-500 block">{item.buyerName || '-'}</span>
                            </td>
                            <td className="px-3 py-2 font-mono font-bold">{item.quantity}</td>
                            <td className="px-3 py-2">
                              {item.sheetWorker ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                                  {item.sheetWorker}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 font-semibold">
                                  <Clock className="h-3 w-3" />
                                  Menunggu Take WA
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 font-mono text-[10px] text-slate-600">{item.matchedOrderId}</td>
                            <td className="px-3 py-2">
                              {item.status === 'UPDATED' && (
                                <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  {result.dryRun ? 'Akan Update' : 'Diperbarui'}
                                </span>
                              )}
                              {item.status === 'CREATED' && (
                                <span className="inline-flex items-center gap-1 text-indigo-700 font-bold">
                                  <PlusCircle className="h-3.5 w-3.5" />
                                  {result.dryRun ? 'Akan Ditulis ke Web' : 'Ditulis ke Web GM'}
                                </span>
                              )}
                              {item.status === 'WAITING_TAKE' && (
                                <span className="text-amber-700 font-semibold">Menunggu Take WA</span>
                              )}
                              {item.status === 'ALREADY_SYNCED' && (
                                <span className="text-sky-700 font-semibold">Sudah Sinkron</span>
                              )}
                              {item.status === 'AMBIGUOUS' && (
                                <span className="inline-flex items-center gap-1 text-rose-700 font-bold">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  Ambigu
                                </span>
                              )}
                              {item.status === 'FAILED_UPDATE' && (
                                <span className="inline-flex items-center gap-1 text-rose-700 font-bold" title={item.error}>
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  Gagal
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
