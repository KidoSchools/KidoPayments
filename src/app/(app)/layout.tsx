import { AppHeader } from '@/components/AppHeader';
import { ToastProvider } from '@/components/Toast';
import { pageActor } from '@/server/page';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await pageActor();
  return (
    <ToastProvider>
      <AppHeader name={me.name} email={me.email} roleLine={me.roleLine} initials={me.initials} roles={me.roles} />
      <main className="page" id="main">
        {children}
      </main>
    </ToastProvider>
  );
}
