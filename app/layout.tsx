import './globals.css';
import { cookies } from 'next/headers';
import { SESSION_COOKIE, verifySession } from '@/lib/auth';
import { logout } from '@/lib/actions';

export const metadata = { title: 'The Initial | Testing', description: 'A/B testing platform by The Initial' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const signedIn = await verifySession(cookies().get(SESSION_COOKIE)?.value);
  return (
    <html lang="en">
      <body>
        {signedIn && (
          <header className="topbar">
            <a href="/" className="brand">The Initial <span>Testing</span></a>
            <nav>
              <a href="/">Clients</a>
              <a href="/calculator">Calculator</a>
            </nav>
            <form action={logout}><button className="btn ghost small">Log out</button></form>
          </header>
        )}
        <main>{children}</main>
      </body>
    </html>
  );
}
