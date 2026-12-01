import React, { useState, useRef } from 'react';
import {
  FileSpreadsheet,
  Upload,
  X,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  Calendar,
  FileText,
  Sparkles,
  Globe,
  Eye,
  ShieldAlert,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from '../utils/toast';
import { getAuthHeaders } from '../lib/auth';
import { sanitizeUrl } from '../utils/security';
import { ShopeeOrder } from '../types';

interface CsvImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  existingOrders?: ShopeeOrder[];
}

interface CandidateMatchInfo {
  supabaseId: string;
  wibDate: string | null;
  storeName: string;
  buyerName: string;
  targetLink: string;
  quantity: number;
  serviceType: string;
  orderType: string;
  workOrder: string;
  paymentStatus: string | null;
  score: number;
  reason: string;
  isSameWibDate: boolean;
  isNearWibDate: boolean;
}

type AuditStatus =
  | 'MATCHED'
  | 'ALREADY_IMPORTED'
  | 'DOUBTFUL_CANDIDATE'
  | 'HISTORICAL_CANDIDATE'
  | 'NEEDS_CHECK'
  | 'UNMATCHED_NEW';

interface PreviewRow {
  rowKey: string;
  rowNumber: number;
  sourceTab: string;
  sourceKey: string;
  sheetOrderNo: string;
  orderNoIssue: 'NONE' | 'MISSING_ORDER_NO' | 'AMBIGUOUS_ORDER_NO' | 'DUPLICATE_IN_BATCH';
  uniqueRef: string;
  deterministicId: string;
  wibDate: string | null;
  isDateExplicit: boolean;
  targetLink: string;
  normalizedLink: string;
  quantity: number;
  storeName: string;
  buyerName: string;
  clientDisplay: string;
  serviceType: string;
  orderType: 'REPORT_ALL_SOSMED' | 'SPAM_WA';
  rawPaymentStatus: string;
  paymentStatus: string;
  auditStatus: AuditStatus;
  auditReason: string;
  issues: string[];
  candidates: CandidateMatchInfo[];
  matchedSupabaseId: string | null;
  matchedPaymentStatus: string | null;
  canImport: boolean;
  requiresOverride: boolean;
}

interface PreviewResponse {
  success: boolean;
  sourceKey: string;
  sourceLabel: string;
  hasSecretKey: boolean;
  secretKeyWarning?: string;
  summary: {
    totalParsedRows: number;
    sosmedRowsCount: number;
    filteredOutCount: number;
    matchedCount: number;
    alreadyImportedCount: number;
    doubtfulCount: number;
    historicalCount: number;
    needsCheckCount: number;
    unmatchedNewCount: number;
    existingSosmedOnTargetDate: number | null;
    sourceTabsRead: string[];
  };
  rows: PreviewRow[];
  error?: string;
}

interface ConfirmItemResult {
  rowKey: string;
  sheetOrderNo: string;
  uniqueRef: string;
  outcome: string;
  supabaseId?: string;
  paymentStatus?: string;
  rollbackSucceeded?: boolean;
  message: string;
}

interface ConfirmResponse {
  success: boolean;
  importedCount: number;
  skippedCount: number;
  blockedCount: number;
  failedCount: number;
  results: ConfirmItemResult[];
  error?: string;
}

const AUDIT_BADGE: Record<AuditStatus, { label: string; className: string }> = {
  MATCHED: {
    label: 'Cocok (Sudah Ada)',
    className: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  },
  ALREADY_IMPORTED: {
    label: 'Sudah Diimpor',
    className: 'bg-teal-100 text-teal-800 border-teal-200',
  },
  DOUBTFUL_CANDIDATE: {
    label: 'Kandidat Meragukan',
    className: 'bg-amber-100 text-amber-800 border-amber-300',
  },
  HISTORICAL_CANDIDATE: {
    label: 'Kemiripan Tanggal Lain',
    className: 'bg-purple-100 text-purple-800 border-purple-200',
  },
  NEEDS_CHECK: {
    label: 'Perlu Dicek',
    className: 'bg-rose-100 text-rose-800 border-rose-200',
  },
  UNMATCHED_NEW: {
    label: 'Kandidat Nihil',
    className: 'bg-sky-100 text-sky-800 border-sky-200',
  },
};

export function CsvImportModal({
  isOpen,
  onClose,
  onSuccess,
}: CsvImportModalProps) {
  const [inputMode, setInputMode] = useState<'sheet_url' | 'csv' | 'paste'>('sheet_url');
  const [sheetUrl, setSheetUrl] = useState(
    'https://docs.google.com/spreadsheets/d/1OQ38cPjGPNcc6G2lQuQLwDlXTQMIqoUvNN0jaWCZwHI/edit'
  );
  const [tabName, setTabName] = useState<'auto' | 'KELOLADATA' | 'shopee_orders' | 'REPORT ALL SOSMED' | 'JASA SPAM WHATSAPP'>('auto');
  const [rawText, setRawText] = useState('');
  const [fileName, setFileName] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [targetWibDate, setTargetWibDate] = useState('');
  const [orderTypeFilter, setOrderTypeFilter] = useState<'REPORT_ALL_SOSMED' | 'SPAM_WA' | 'ALL'>('REPORT_ALL_SOSMED');

  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [overrideKeys, setOverrideKeys] = useState<Set<string>>(new Set());
  const [auditFilter, setAuditFilter] = useState<'all' | 'review' | 'needs_check' | 'unmatched' | 'matched'>('all');
  const [confirmResult, setConfirmResult] = useState<ConfirmResponse | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const resetResults = () => {
    setPreview(null);
    setSelectedKeys(new Set());
    setOverrideKeys(new Set());
    setConfirmResult(null);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = String(event.target?.result || '');
      setRawText(content);
      resetResults();
    };
    reader.readAsText(file);
  };

  const buildPayload = () => ({
    sourceType: inputMode,
    sheetUrl: inputMode === 'sheet_url' ? sheetUrl.trim() : undefined,
    tabName,
    csvText: inputMode !== 'sheet_url' ? rawText : undefined,
    sourceName: inputMode === 'csv' ? (fileName || 'upload-csv') : (inputMode === 'paste' ? 'paste-csv' : sheetUrl.trim()),
    defaultDate: selectedDate.trim() || undefined,
    orderTypeFilter,
    targetWibDate: targetWibDate.trim() || undefined,
  });

  const handleGeneratePreview = async () => {
    if (inputMode === 'sheet_url' && !sheetUrl.trim()) {
      toast.error('Masukkan URL Google Spreadsheet terlebih dahulu.');
      return;
    }
    if (inputMode !== 'sheet_url' && !rawText.trim()) {
      toast.error('Masukkan atau upload data CSV/TSV terlebih dahulu.');
      return;
    }

    setIsLoadingPreview(true);
    setConfirmResult(null);
    try {
      const res = await fetch('/api/imports/report-sosmed/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify(buildPayload()),
      });
      const data: PreviewResponse = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Gagal membuat pratinjau impor.');
      }
      setPreview(data);
      // Do NOT auto-select uncertain or unverified entries; admin checks explicitly after review
      setSelectedKeys(new Set());
      setOverrideKeys(new Set());
      toast.success(`Pratinjau siap: ${data.summary.sosmedRowsCount} entri ditemukan.`);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal memuat pratinjau.');
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const toggleSelectRow = (row: PreviewRow) => {
    if (!row.canImport) return;
    const nextSel = new Set(selectedKeys);
    const nextOvr = new Set(overrideKeys);
    if (nextSel.has(row.rowKey)) {
      nextSel.delete(row.rowKey);
      nextOvr.delete(row.rowKey);
    } else {
      nextSel.add(row.rowKey);
      if (row.requiresOverride) {
        nextOvr.add(row.rowKey);
      }
    }
    setSelectedKeys(nextSel);
    setOverrideKeys(nextOvr);
  };

  const selectVerifiedNewOnly = () => {
    if (!preview) return;
    const nextSel = new Set(selectedKeys);
    let added = 0;
    for (const row of preview.rows) {
      if (row.auditStatus === 'UNMATCHED_NEW' && row.canImport && !row.requiresOverride) {
        if (!nextSel.has(row.rowKey)) {
          nextSel.add(row.rowKey);
          added++;
        }
      }
    }
    setSelectedKeys(nextSel);
    if (added > 0) {
      toast.info(`${added} entri berstatus Kandidat Nihil dipilih. Tetap periksa sebelum konfirmasi simpan.`);
    } else {
      toast.info('Tidak ada entri tambahan berstatus Kandidat Nihil yang memenuhi syarat.');
    }
  };

  const handleConfirmImport = async () => {
    if (!preview) return;
    if (selectedKeys.size === 0) {
      toast.error('Centang minimal satu entri yang sudah diverifikasi untuk diimpor.');
      return;
    }

    setIsConfirming(true);
    try {
      const res = await fetch('/api/imports/report-sosmed/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          ...buildPayload(),
          selectedRowKeys: Array.from(selectedKeys),
          allowDoubtfulOverrides: Array.from(overrideKeys),
        }),
      });
      const data: ConfirmResponse = await res.json();
      setConfirmResult(data);

      if (!res.ok || !data.success || data.failedCount > 0) {
        toast.error(
          data.error ||
            `Impor gagal pada ${data.failedCount} entri (penulisan status bayar dibatalkan/rollback).`
        );
        if (data.importedCount > 0) {
          onSuccess();
        }
        return;
      }

      if (data.importedCount > 0) {
        toast.success(
          `Berhasil mengimpor ${data.importedCount} order baru ke shopee_orders & gm_pay_order_status.`
        );
        onSuccess();
      } else {
        toast.info(
          `Tidak ada order baru yang dibuat (${data.skippedCount} dilewati karena sudah ada, ${data.blockedCount} diblokir untuk dicek).`
        );
      }

      // Refresh preview immediately so re-running shows updated ALREADY_IMPORTED state
      await handleGeneratePreview();
    } catch (err: any) {
      toast.error(err?.message || 'Terjadi kesalahan saat menyimpan impor.');
    } finally {
      setIsConfirming(false);
    }
  };

  const visibleRows = (preview?.rows || []).filter((r) => {
    if (auditFilter === 'all') return true;
    if (auditFilter === 'review') return r.auditStatus === 'DOUBTFUL_CANDIDATE' || r.auditStatus === 'HISTORICAL_CANDIDATE';
    if (auditFilter === 'needs_check') return r.auditStatus === 'NEEDS_CHECK';
    if (auditFilter === 'unmatched') return r.auditStatus === 'UNMATCHED_NEW';
    if (auditFilter === 'matched') return r.auditStatus === 'MATCHED' || r.auditStatus === 'ALREADY_IMPORTED';
    return true;
  });

  const busy = isLoadingPreview || isConfirming;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-6xl w-full max-h-[94vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-orange-50 via-white to-purple-50 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-orange-600 text-white flex items-center justify-center shadow-md shadow-orange-500/20">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900 leading-tight">
                Impor &amp; Verifikasi Report Sosmed (KELOLADATA / shopee_orders / CSV)
              </h2>
              <p className="text-xs text-slate-500">
                Pratinjau kecocokan WIB, kandidat meragukan, idempotensi nomor order, dan sinkron status bayar server
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1 text-slate-700">
          {/* Config bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                <FileSpreadsheet className="w-3.5 h-3.5 text-orange-500" />
                Tab Spreadsheet
              </label>
              <select
                value={tabName}
                onChange={(e) => {
                  setTabName(e.target.value as any);
                  resetResults();
                }}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-orange-500"
              >
                <option value="auto">Otomatis (KELOLADATA + shopee_orders + Tab Bot)</option>
                <option value="KELOLADATA">KELOLADATA (Sheet Lama)</option>
                <option value="shopee_orders">shopee_orders (Format Standar)</option>
                <option value="REPORT ALL SOSMED">REPORT ALL SOSMED (Tab Bot)</option>
                <option value="JASA SPAM WHATSAPP">JASA SPAM WHATSAPP (Tab Bot)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                <Calendar className="w-3.5 h-3.5 text-purple-500" />
                Filter Tanggal WIB (Opsional)
              </label>
              <input
                type="date"
                value={targetWibDate}
                onChange={(e) => {
                  setTargetWibDate(e.target.value);
                  resetResults();
                }}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-purple-500"
              />
            </div>

            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                Tanggal Fallback CSV Lama
              </label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  setSelectedDate(e.target.value);
                  resetResults();
                }}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-orange-500"
              />
            </div>

            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
                Filter Kategori
              </label>
              <select
                value={orderTypeFilter}
                onChange={(e) => {
                  setOrderTypeFilter(e.target.value as any);
                  resetResults();
                }}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-emerald-500"
              >
                <option value="REPORT_ALL_SOSMED">Report Sosmed</option>
                <option value="SPAM_WA">Spam WA</option>
                <option value="ALL">Semua Baris Order</option>
              </select>
            </div>
          </div>

          {/* Input Mode Switcher */}
          <div className="flex flex-wrap border-b border-slate-200 gap-4 sm:gap-6">
            <button
              type="button"
              onClick={() => {
                setInputMode('sheet_url');
                resetResults();
              }}
              className={`pb-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
                inputMode === 'sheet_url'
                  ? 'border-orange-500 text-orange-600'
                  : 'border-transparent text-slate-400 hover:text-slate-600'
              }`}
            >
              <Globe className="w-4 h-4" />
              Google Sheets (KELOLADATA / shopee_orders)
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMode('csv');
                resetResults();
              }}
              className={`pb-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
                inputMode === 'csv'
                  ? 'border-orange-500 text-orange-600'
                  : 'border-transparent text-slate-400 hover:text-slate-600'
              }`}
            >
              <Upload className="w-4 h-4" />
              Upload File CSV / TSV
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMode('paste');
                resetResults();
              }}
              className={`pb-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
                inputMode === 'paste'
                  ? 'border-orange-500 text-orange-600'
                  : 'border-transparent text-slate-400 hover:text-slate-600'
              }`}
            >
              <FileText className="w-4 h-4" />
              Paste Teks CSV / Sheets
            </button>
          </div>

          {/* Input Panel */}
          {inputMode === 'sheet_url' && (
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={sheetUrl}
                onChange={(e) => {
                  setSheetUrl(e.target.value);
                  resetResults();
                }}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                className="flex-1 bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-mono text-slate-800 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
              />
              <button
                type="button"
                onClick={handleGeneratePreview}
                disabled={busy}
                className="px-5 py-2.5 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shrink-0"
              >
                {isLoadingPreview ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
                <span>Muat Pratinjau</span>
              </button>
            </div>
          )}

          {inputMode === 'csv' && (
            <div className="space-y-3">
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-200 hover:border-orange-400 rounded-2xl p-6 text-center bg-slate-50/50 hover:bg-orange-50/20 transition-all cursor-pointer"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.tsv,.txt"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <Upload className="w-6 h-6 text-orange-600 mx-auto mb-2" />
                <p className="text-xs font-bold text-slate-700">
                  {fileName ? `File terpilih: ${fileName}` : 'Klik untuk memilih file CSV / TSV (KELOLADATA atau shopee_orders)'}
                </p>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleGeneratePreview}
                  disabled={busy || !rawText.trim()}
                  className="px-5 py-2.5 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isLoadingPreview ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
                  <span>Analisis &amp; Muat Pratinjau</span>
                </button>
              </div>
            </div>
          )}

          {inputMode === 'paste' && (
            <div className="space-y-2.5">
              <textarea
                rows={5}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  resetResults();
                }}
                placeholder="Paste baris CSV/TSV dari KELOLADATA atau shopee_orders (termasuk header seperti Tanggal, No Order, Nama Toko, Nama Klien, LINK Target, SPAM, Order, Status Bayar)..."
                className="w-full bg-slate-50 border border-slate-200 rounded-2xl p-3.5 text-xs font-mono focus:outline-none focus:border-orange-500"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleGeneratePreview}
                  disabled={busy || !rawText.trim()}
                  className="px-5 py-2.5 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isLoadingPreview ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
                  <span>Analisis &amp; Muat Pratinjau</span>
                </button>
              </div>
            </div>
          )}

          {/* Secret key warning */}
          {preview && !preview.hasSecretKey && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-3 text-xs text-rose-800">
              <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Konfigurasi Server Secret Key Belum Terpasang</p>
                <p className="mt-0.5 text-[11px]">{preview.secretKeyWarning}</p>
              </div>
            </div>
          )}

          {/* Confirm outcome banner */}
          {confirmResult && (
            <div
              className={`p-4 rounded-2xl border text-xs space-y-2 ${
                confirmResult.success && confirmResult.failedCount === 0
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-black">
                  {confirmResult.success && confirmResult.failedCount === 0 ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-600" />
                  )}
                  <span>
                    {confirmResult.success && confirmResult.failedCount === 0
                      ? 'Hasil Konfirmasi Impor'
                      : 'Impor Gagal / Sebagian Dibatalkan'}
                  </span>
                </div>
                <span className="font-mono text-[11px]">
                  Impor: {confirmResult.importedCount} | Lewati: {confirmResult.skippedCount} | Diblokir: {confirmResult.blockedCount} | Gagal: {confirmResult.failedCount}
                </span>
              </div>
              {confirmResult.error && <p className="font-semibold">{confirmResult.error}</p>}
              {confirmResult.results.length > 0 && (
                <div className="max-h-32 overflow-y-auto bg-white/80 rounded-xl p-2 border border-slate-200/70 space-y-1 text-[11px]">
                  {confirmResult.results.map((item) => (
                    <div key={item.rowKey} className="flex items-start justify-between gap-2">
                      <span className="font-mono font-bold text-slate-700">#{item.sheetOrderNo || '-'}</span>
                      <span className="flex-1 text-slate-700">{item.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Preview Summary & Audit Table */}
          {preview && (
            <div className="space-y-4">
              {/* Audit stats */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold text-slate-500 uppercase">Total Sosmed</div>
                  <div className="text-lg font-black text-slate-900">{preview.summary.sosmedRowsCount}</div>
                  {preview.summary.existingSosmedOnTargetDate !== null && (
                    <div className="text-[10px] text-slate-500">Prod WIB: {preview.summary.existingSosmedOnTargetDate}</div>
                  )}
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="text-[10px] font-bold text-emerald-700 uppercase">Cocok</div>
                  <div className="text-lg font-black text-emerald-900">{preview.summary.matchedCount}</div>
                  <div className="text-[10px] text-emerald-700">Sudah diimpor: {preview.summary.alreadyImportedCount}</div>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                  <div className="text-[10px] font-bold text-amber-700 uppercase">Meragukan</div>
                  <div className="text-lg font-black text-amber-900">{preview.summary.doubtfulCount}</div>
                  <div className="text-[10px] text-amber-700">Periksa kandidat</div>
                </div>
                <div className="p-3 rounded-xl bg-purple-50 border border-purple-200">
                  <div className="text-[10px] font-bold text-purple-700 uppercase">Tanggal Lain</div>
                  <div className="text-lg font-black text-purple-900">{preview.summary.historicalCount}</div>
                  <div className="text-[10px] text-purple-700">Kemiripan historis</div>
                </div>
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                  <div className="text-[10px] font-bold text-rose-700 uppercase">Perlu Dicek</div>
                  <div className="text-lg font-black text-rose-900">{preview.summary.needsCheckCount}</div>
                  <div className="text-[10px] text-rose-700">No order/data cek</div>
                </div>
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200">
                  <div className="text-[10px] font-bold text-sky-700 uppercase">Kandidat Nihil</div>
                  <div className="text-lg font-black text-sky-900">{preview.summary.unmatchedNewCount}</div>
                  <div className="text-[10px] text-sky-700">Pilih manual jika sah</div>
                </div>
              </div>

              {/* Filter & selection controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'all', label: `Semua (${preview.rows.length})` },
                    { id: 'review', label: `Meragukan/Historis (${preview.summary.doubtfulCount + preview.summary.historicalCount})` },
                    { id: 'needs_check', label: `Perlu Dicek (${preview.summary.needsCheckCount})` },
                    { id: 'unmatched', label: `Kandidat Nihil (${preview.summary.unmatchedNewCount})` },
                    { id: 'matched', label: `Cocok/Ada (${preview.summary.matchedCount + preview.summary.alreadyImportedCount})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setAuditFilter(tab.id as any)}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                        auditFilter === tab.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={selectVerifiedNewOnly}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-sky-50 text-sky-700 border border-sky-200 hover:bg-sky-100 cursor-pointer"
                  >
                    Centang Kandidat Nihil ({preview.summary.unmatchedNewCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKeys(new Set());
                      setOverrideKeys(new Set());
                    }}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 text-slate-600 hover:bg-slate-200 cursor-pointer"
                  >
                    Reset Pilihan
                  </button>
                </div>
              </div>

              {/* Preview Table */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden max-h-[38vh] overflow-y-auto overflow-x-auto">
                <table className="w-full text-left text-[11px] border-collapse min-w-[980px]">
                  <thead className="bg-slate-100 text-slate-700 font-bold sticky top-0 z-10">
                    <tr>
                      <th className="p-2.5 w-14 text-center">Impor</th>
                      <th className="p-2.5">No Order Sheets</th>
                      <th className="p-2.5">Tanggal WIB</th>
                      <th className="p-2.5">Link Target</th>
                      <th className="p-2.5 text-right">Unit</th>
                      <th className="p-2.5">Toko / Klien</th>
                      <th className="p-2.5">Status Bayar</th>
                      <th className="p-2.5">Kandidat ID Supabase &amp; Audit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleRows.map((row) => {
                      const badge = AUDIT_BADGE[row.auditStatus];
                      const checked = selectedKeys.has(row.rowKey);
                      const safeHref = sanitizeUrl(row.targetLink);
                      return (
                        <tr key={row.rowKey} className={checked ? 'bg-orange-50/40' : 'hover:bg-slate-50/70'}>
                          <td className="p-2.5 text-center align-top">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!row.canImport || !preview.hasSecretKey}
                              onChange={() => toggleSelectRow(row)}
                              className="h-4 w-4 rounded text-orange-600 focus:ring-orange-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                              title={
                                !row.canImport
                                  ? 'Tidak dapat diimpor langsung (sudah ada atau nomor order perlu dicek)'
                                  : row.requiresOverride
                                    ? 'Centang untuk konfirmasi impor manual setelah memeriksa kandidat'
                                    : 'Centang untuk konfirmasi impor order baru'
                              }
                            />
                          </td>
                          <td className="p-2.5 align-top">
                            <div className="font-mono font-bold text-slate-900">
                              {row.sheetOrderNo || <span className="text-rose-600">(Kosong)</span>}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {row.sourceTab} • Baris {row.rowNumber}
                            </div>
                          </td>
                          <td className="p-2.5 align-top whitespace-nowrap">
                            <div className="font-mono font-semibold text-slate-800">{row.wibDate || '-'}</div>
                            {!row.isDateExplicit && row.wibDate && (
                              <span className="text-[10px] text-amber-600">Fallback CSV</span>
                            )}
                          </td>
                          <td className="p-2.5 align-top max-w-[200px]">
                            {safeHref !== '#' ? (
                              <a
                                href={safeHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 hover:underline font-mono text-[10px] flex items-center gap-1 truncate"
                                title={row.targetLink}
                              >
                                <span className="truncate">{row.targetLink}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ) : (
                              <span className="text-slate-500 font-mono text-[10px] break-all">
                                {row.targetLink || '-'}
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 align-top text-right font-mono font-bold text-slate-900">
                            {row.quantity}
                          </td>
                          <td className="p-2.5 align-top">
                            <div className="font-bold text-slate-800">{row.storeName || '-'}</div>
                            <div className="text-[10px] text-slate-500">{row.buyerName || '-'} • {row.serviceType}</div>
                          </td>
                          <td className="p-2.5 align-top">
                            <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-bold text-[10px] text-slate-800">
                              {row.paymentStatus}
                            </span>
                            {row.rawPaymentStatus && row.rawPaymentStatus !== '-' && row.rawPaymentStatus !== row.paymentStatus && (
                              <div className="text-[10px] text-slate-400 mt-0.5">Asli: {row.rawPaymentStatus}</div>
                            )}
                          </td>
                          <td className="p-2.5 align-top space-y-1 min-w-[260px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${badge.className}`}>
                                {badge.label}
                              </span>
                              {row.matchedSupabaseId && (
                                <span className="font-mono text-[10px] font-bold text-slate-800 bg-white border border-slate-200 px-1.5 py-0.5 rounded">
                                  {row.matchedSupabaseId}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-600">{row.auditReason}</div>
                            {row.candidates.length > 0 && !row.matchedSupabaseId && (
                              <div className="space-y-1 pt-1">
                                {row.candidates.map((cand) => (
                                  <div
                                    key={cand.supabaseId}
                                    className="p-1.5 rounded-lg bg-white border border-slate-200 text-[10px] space-y-0.5"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-mono font-bold text-slate-900">{cand.supabaseId}</span>
                                      <span className="text-slate-500">
                                        {cand.wibDate || '-'} • {cand.quantity} unit
                                      </span>
                                    </div>
                                    <div className="text-slate-600">
                                      {cand.storeName} / {cand.buyerName} — {cand.reason}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                            {row.requiresOverride && row.canImport && (
                              <div className="flex items-center gap-1 text-[10px] text-amber-700 font-semibold pt-0.5">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>Keputusan admin diperlukan sebelum centang impor</span>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {visibleRows.length === 0 && (
                      <tr>
                        <td colSpan={8} className="p-6 text-center text-xs text-slate-400">
                          Tidak ada baris pada filter ini.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2.5 text-xs font-bold text-slate-600 hover:text-slate-800 hover:bg-slate-200/50 rounded-xl transition-colors cursor-pointer"
          >
            Tutup
          </button>

          <div className="flex items-center gap-3">
            {preview && (
              <span className="text-xs text-slate-600 font-semibold">
                {selectedKeys.size} entri dipilih untuk dikonfirmasi
              </span>
            )}
            <button
              type="button"
              onClick={handleConfirmImport}
              disabled={busy || !preview || !preview.hasSecretKey || selectedKeys.size === 0}
              className="px-5 py-2.5 bg-orange-600 hover:bg-orange-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-extrabold uppercase tracking-wider rounded-xl shadow-md shadow-orange-500/20 flex items-center gap-2 transition-all cursor-pointer"
            >
              {isConfirming ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Menyimpan via Server...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Konfirmasi Impor ({selectedKeys.size})</span>
                </>
              )}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
