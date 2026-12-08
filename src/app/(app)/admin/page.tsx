import { redirect } from 'next/navigation';
import { canManageMasters } from '@/domain/access';
import { pageActor } from '@/server/page';

export default async function AdminHome() {
  const me = await pageActor();
  redirect(canManageMasters(me) ? '/admin/people' : '/admin/vendors');
}
