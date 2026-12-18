import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { isValidId } from '@/models/common';
import { FileObject } from '@/models/Support';
import { listMasters } from '@/server/masters';
import { pageActor, plain, requirePageRole } from '@/server/page';
import { getVendor, zohoVendorStatus } from '@/server/vendors';
import { VendorForm, type VendorJson } from './VendorForm';

export default async function VendorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ bill?: string }> }) {
  const me = await pageActor();
  requirePageRole(me, 'admin', 'finance');
  const { id } = await params;
  const { bill } = await searchParams;
  const vendor = id === 'new' ? null : await getVendor(id).catch(() => null);
  if (id !== 'new' && !vendor) notFound();
  const [categories, zoho] = await Promise.all([listMasters('category', { activeOnly: true }), zohoVendorStatus()]);
  const docIds = (vendor?.documents ?? []).map((d: { fileId: unknown }) => d.fileId);
  const files = docIds.length ? await FileObject.find({ _id: { $in: docIds } }).select('name contentType').lean() : [];
  // Came from a held bill in the payment run: go back there once verified.
  const backTo = bill && isValidId(bill) ? `/payments?bill=${bill}` : null;

  return (
    <>
      <Link href={backTo ?? '/admin/vendors'} className="back-link">
        <Icon name="back" size={16} /> {backTo ? 'Payment run' : 'All vendors'}
      </Link>
      <VendorForm
        vendor={vendor ? (plain(vendor) as unknown as VendorJson) : null}
        categories={categories.map((c) => ({ id: String(c._id), label: c.name, meta: c.code }))}
        fileNames={Object.fromEntries(files.map((f) => [String(f._id), f.name]))}
        zohoConnected={zoho.connected.length > 0}
        backTo={backTo}
      />
    </>
  );
}
