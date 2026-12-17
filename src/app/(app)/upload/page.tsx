import { COMPANY_SHORT } from '@/domain/billedTo';
import type { Company } from '@/domain/types';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isEditable } from '@/domain/workflow';
import type { BillStatus } from '@/domain/types';
import { isExtractionConfigured, config } from '@/lib/config';
import { isValidId } from '@/models/common';
import { getBillDetail } from '@/server/bills';
import { listMasters } from '@/server/masters';
import { pageActor, plain, requirePageRole } from '@/server/page';
import { BillForm, type BillFormProps } from './BillForm';

export const metadata: Metadata = { title: 'Upload A Bill' };

export default async function UploadPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const me = await pageActor();
  requirePageRole(me, 'requester');
  const { id } = await searchParams;

  const [centres, categories] = await Promise.all([listMasters('centre', { activeOnly: true }), listMasters('category', { activeOnly: true })]);
  let initial: BillFormProps['initial'] = null;
  if (id) {
    if (!isValidId(id)) notFound();
    const detail = await getBillDetail(me, id).catch(() => null);
    if (!detail || detail.bill.requesterId !== me.id || !isEditable(detail.bill.status as BillStatus)) notFound();
    initial = plain(detail) as unknown as BillFormProps['initial'];
  }

  return (
    <BillForm
      initial={initial}
      centres={centres.map((c) => ({ id: String(c._id), label: c.name, meta: [c.code, c.company ? COMPANY_SHORT[c.company as Company] : ''].filter(Boolean).join(' · '), company: c.company ?? undefined }))}
      categories={categories.map((c) => ({ id: String(c._id), label: c.name, meta: c.code }))}
      baseCentreId={me.baseCostCentreId}
      extractionOn={isExtractionConfigured()}
      maxMb={config().MAX_UPLOAD_MB}
    />
  );
}
