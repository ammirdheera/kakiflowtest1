/**
 * middleware.ts
 * Refreshes the Supabase auth cookie on every request so a Server Component
 * render never sees an expired session, and keeps the public co-broke page and
 * the cron route out of the auth path entirely.
 */

import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request: { headers: request.headers } });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  // Demo mode: nothing to refresh.
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      get: (name: string) => request.cookies.get(name)?.value,
      set: (name: string, value: string, options: CookieOptions) => {
        request.cookies.set({ name, value, ...options });
        response = NextResponse.next({ request: { headers: request.headers } });
        response.cookies.set({ name, value, ...options });
      },
      remove: (name: string, options: CookieOptions) => {
        request.cookies.set({ name, value: '', ...options });
        response = NextResponse.next({ request: { headers: request.headers } });
        response.cookies.set({ name, value: '', ...options });
      },
    },
  });

  // Touching getUser() is what performs the refresh.
  await supabase.auth.getUser();
  return response;
}

export const config = {
  matcher: [
    /*
     * Everything except:
     *   - /book/*   the public no-login co-broke booking page
     *   - /api/*    route handlers do their own auth (cron uses CRON_SECRET)
     *   - static assets, the manifest and the service worker
     */
    '/((?!book|api|_next/static|_next/image|favicon.ico|sw\\.js|manifest\\.webmanifest|icons|apple-icon).*)',
  ],
};
