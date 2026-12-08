import type { Metadata, Viewport } from 'next';
import { Montserrat, Quicksand } from 'next/font/google';
import './globals.css';
import './ui.css';

const body = Montserrat({ subsets: ['latin'], variable: '--font-body', display: 'swap' });
const heading = Quicksand({ subsets: ['latin'], weight: ['500', '600', '700'], variable: '--font-heading', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Kido Payments', template: '%s · Kido Payments' },
  description: 'Upload, approve and pay vendor bills.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#00356b' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" className={`${body.variable} ${heading.variable}`}>
      <body>{children}</body>
    </html>
  );
}
