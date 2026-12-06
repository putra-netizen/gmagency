import type { ReactNode } from 'react';
import { Check, Copy, Edit, Trash2 } from 'lucide-react';

interface OrderRowActionsProps {
  children?: ReactNode;
  copied: boolean;
  onCopy: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}

export function OrderRowActions({ children, copied, onCopy, onEdit, onDelete }: OrderRowActionsProps) {
  return (
    <div className="flex flex-col items-stretch gap-1.5">
      {children}
      <button
        type="button"
        onClick={onCopy}
        className={`flex w-full cursor-pointer items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[9px] font-black transition-colors ${
          copied
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
        }`}
      >
        {copied ? <Check className="h-3 w-3 shrink-0" /> : <Copy className="h-3 w-3 shrink-0" />}
        {copied ? 'Tersalin!' : 'Salin Format'}
      </button>
      {(onEdit || onDelete) && (
        <div className="grid grid-cols-2 gap-1.5">
          {onEdit && (
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-dashed border-blue-200 py-1 text-[10px] font-bold text-blue-600 transition-colors hover:bg-blue-50 hover:text-blue-800"
            >
              <Edit className="h-3 w-3 shrink-0" />
              Edit
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-dashed border-red-200 py-1 text-[10px] font-bold text-red-600 transition-colors hover:bg-red-50"
            >
              <Trash2 className="h-3 w-3 shrink-0" />
              Hapus
            </button>
          )}
        </div>
      )}
    </div>
  );
}
