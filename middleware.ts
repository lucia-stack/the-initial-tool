import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, verifySession } from './lib/auth';

export async function middleware(req: NextRequest) {
  if (await verifySession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = '';
  return NextResponse.redirect(url);
}

// Public: login, the snippet, the collector, static files and the demo site.
export const config = {
  matcher: ['/((?!login|api/snippet|api/collect|api/mcp|api/v1|_next|demo|favicon.ico).*)'],
};
