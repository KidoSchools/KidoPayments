import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { canVerifyVendors } from '@/domain/access';
import { isValidId } from '@/models/common';
import { FileObject } from '@/models/Support';
import { pageActor, plain } from '@/server/page';
import { getVendorForDetails } from '@/server/vendors';
import { VendorForm, type VendorJson } from '../../admin/vendors/[id]/VendorForm';

/** A requester fills in the onboarding form for a new vendor on their bill. */
export default async function VendorDetailsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ bill?: string }> }) {
  const me = await pageActor();
  const { id } = await params;
  const { bill } = await searchParams;
  if (canVerifyVendors(me)) redirect(`/admin/vendors/${id}`);
  const vendor = await getVendorForDetails(me, id).catch(() => null);
  if (!vendor) notFound();
  const docIds = (vendor.documents ?? []).map((d: { fileId: unknown }) => d.fileId);
  const files = docIds.length ? await FileObject.find({ _id: { $in: docIds } }).select('name').lean() : [];
  const back = bill && isValidId(bill) ? `/bills/${bill}` : '/bills';

  return (
    <>
      <Link href={back} className="back-link">
        <Icon name="back" size={16} /> {bill ? 'Back to the bill' : 'All bills'}
      </Link>
      <VendorForm mode="requester" vendor={plain(vendor) as unknown as VendorJson} categories={[]} fileNames={Object.fromEntries(files.map((f) => [String(f._id), f.name]))} />
    </>
  );
}
