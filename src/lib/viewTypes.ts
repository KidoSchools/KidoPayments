import type { BillStatus, Company, Confidence, TdsSection } from '@/domain/types';
import type { getBillDetail } from '@/server/bills';
import type { BillReading } from '@/server/extraction';

/** A bill as JSON (ids and dates are strings), as client components receive it. */
export interface BillJson {
  _id: string;
  number: string;
  status: BillStatus;
  requesterId: string;
  vendorId?: string;
  vendorName?: string;
  gstin?: string;
  billedTo?: Company;
  billedToGstin?: string;
  vendorState?: string;
  invoiceNo?: string;
  invoiceDate?: string;
  billDueDate?: string;
  amounts?: { base: number | null; cgst: number | null; sgst: number | null; igst: number | null; total: number | null };
  read?: BillReading | null;
  categoryId?: string;
  categorySuggestion?: { categoryId?: string; confidence?: Confidence; source?: string };
  categoryChangedByName?: string;
  split?: { method: 'single' | 'equal' | 'pct' | 'amount'; rows: { costCentreId: string; pct?: number; amount?: number }[] };
  envelope?: { mode: 'none' | 'email' | 'po'; approvalId?: string };
  overReason?: string;
  notes?: string;
  urgent?: boolean;
  billFileId?: string;
  otherFileIds?: string[];
  needsL2?: boolean;
  l2Reasons?: string[];
  l1Note?: string;
  submittedAt?: string;
  dueDate?: string;
  payment?: {
    runDate?: string;
    tdsSection?: TdsSection;
    tdsRate?: number;
    tdsAmount?: number;
    net?: number;
    utr?: string;
    paidAt?: string;
    paidToAccount?: string;
  };
  history: { at: string; byName: string; action: string; from?: string; to?: string; comment?: string; reasons?: string[] }[];
  createdAt: string;
  updatedAt: string;
}

type Detail = Awaited<ReturnType<typeof getBillDetail>>;
export type BillDetailJson = Omit<Detail, 'bill'> & { bill: BillJson };

export interface Option {
  /** For cost centres: the company it belongs to. */
  company?: string;
  id: string;
  label: string;
  meta?: string;
}
