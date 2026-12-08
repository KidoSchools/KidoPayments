import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { FileObject } from '@/models/Support';
import { listMasters } from '@/server/masters';
import { pageActor, plain, requirePageRole } from '@/server/page';
import { getVendor } from '@/server/vendors';
import { VendorForm, type VendorJson } from './VendorForm';

export default async function VendorPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await pageActor();
  requirePageRole(me, 'admin', 'finance');
  const { id } = await params;
  const vendor = id === 'new' ? null : await getVendor(id).catch(() => null);
  if (id !== 'new' && !vendor) notFound();
  const categories = await listMasters('category', { activeOnly: true });
  const docIds = (vendor?.documents ?? []).map((d: { fileId: unknown }) => d.fileId);
  const files = docIds.length ? await FileObject.find({ _id: { $in: docIds } }).select('name contentType').lean() : [];

  return (
    <>
      <Link href="/admin/vendors" className="back-link">
        <Icon name="back" size={16} /> All vendors
      </Link>
      <VendorForm
        vendor={vendor ? (plain(vendor) as unknown as VendorJson) : null}
        categories={categories.map((c) => ({ id: String(c._id), label: c.name, meta: c.code }))}
        fileNames={Object.fromEntries(files.map((f) => [String(f._id), f.name]))}
      />
    </>
  );
}
