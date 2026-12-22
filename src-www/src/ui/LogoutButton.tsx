import { useEffect, useState } from 'react';

/** Whether this page comes from vis-3d's own web server with a login (then a logout makes sense). */
let checked: Promise<{ auth: boolean; user?: string } | null> | null = null;
function ownLogin() {
    checked ??= fetch('/vis3d-auth', { cache: 'no-store', credentials: 'same-origin' })
        .then(r => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? (r.json() as Promise<{ auth: boolean; user?: string }>) : null))
        .catch(() => null);
    return checked;
}

/** "Abmelden" – only on the own web server with a login. */
export function LogoutButton({ className = '' }: { className?: string }) {
    const [user, setUser] = useState<string | null>(null);
    useEffect(() => {
        let alive = true;
        void ownLogin().then(r => alive && r?.auth && setUser(r.user ?? ''));
        return () => {
            alive = false;
        };
    }, []);
    if (user === null) return null;
    return (
        <a className={`logout-link ${className}`} href="/logout" title={user ? `Angemeldet als ${user} – abmelden` : 'Abmelden'}>
            ⎋ Abmelden
        </a>
    );
}
