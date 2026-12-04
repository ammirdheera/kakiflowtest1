import type { MetadataRoute } from 'next';

/**
 * PWA manifest. Served by Next at /manifest.webmanifest.
 * `display: standalone` + the Apple meta tags in app/layout.tsx give an
 * installable, chrome-less app on both iOS and Android.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'KakiFlow SG — Agent Command Centre',
    short_name: 'KakiFlow',
    description:
      'WhatsApp-first CRM, voice-to-PDPA logger, MOP/SSD & life-stage radar and co-broke viewing coordinator for Singapore property agents and financial advisers.',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#f7f8fb',
    theme_color: '#075e54',
    lang: 'en-SG',
    dir: 'ltr',
    categories: ['business', 'productivity'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Voice log a lead', short_name: 'Voice log', url: '/dashboard?voice=1' },
      { name: 'Today’s radar', short_name: 'Radar', url: '/dashboard' },
      { name: 'Viewings', short_name: 'Viewings', url: '/listings' },
    ],
  };
}
