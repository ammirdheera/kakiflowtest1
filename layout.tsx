import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'KakiFlow SG — Agent Command Centre',
  description:
    'WhatsApp-first CRM, voice-to-PDPA logger, MOP/SSD & life-stage radar and co-broke viewing coordinator for Singapore property agents and financial advisers.',
  applicationName: 'KakiFlow SG',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'KakiFlow SG' },
  formatDetection: { telephone: false },
  manifest: '/manifest.webmanifest',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: '#075e54',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-SG">
      <body>{children}</body>
    </html>
  );
}
