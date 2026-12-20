/**
 * Web Push in the browser: whether this device can get it, and why not. The
 * signing up itself is in ui/PushSettings.tsx, the sending in the adapter (lib/push.cjs).
 */

export type PushLevel = 'info' | 'warn' | 'alarm';

export const PUSH_LEVELS: { value: PushLevel; label: string }[] = [
    { value: 'info', label: 'Alle Nachrichten' },
    { value: 'warn', label: 'Warnungen und Alarme' },
    { value: 'alarm', label: 'Nur Alarme' },
];

export interface PushEnv {
    secure: boolean;
    serviceWorker: boolean;
    pushManager: boolean;
    notification: boolean;
    permission?: string;
    userAgent: string;
    /** Started from the home screen (installed web app). */
    standalone: boolean;
    demo: boolean;
}

export type PushSupport = { ok: true } | { ok: false; reason: string; fix?: string };

const isApple = (ua: string) => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua));

/** Whether push can be switched on here – and if not, what to do. */
export function pushSupport(e: PushEnv): PushSupport {
    if (e.demo) return { ok: false, reason: 'In der Demo gibt es kein Push.' };
    if (!e.secure)
        return {
            ok: false,
            reason: 'Push braucht eine sichere Verbindung (HTTPS).',
            fix: 'vis-3d über https aufrufen – z. B. den Web-Adapter mit Zertifikat betreiben oder über einen Reverse-Proxy / ioBroker.pro.',
        };
    if (isApple(e.userAgent) && !e.standalone)
        return {
            ok: false,
            reason: 'Auf iPhone und iPad gibt es Push nur für die installierte App (ab iOS 16.4).',
            fix: 'In Safari: Teilen → „Zum Home-Bildschirm“, dann vis-3d vom Home-Bildschirm öffnen und hier einschalten.',
        };
    if (!e.serviceWorker || !e.pushManager || !e.notification) return { ok: false, reason: 'Dieser Browser kann keine Push-Benachrichtigungen empfangen.' };
    if (e.permission === 'denied')
        return { ok: false, reason: 'Benachrichtigungen sind für diese Seite blockiert.', fix: 'In den Einstellungen des Browsers bzw. des Geräts für diese Seite erlauben.' };
    return { ok: true };
}

/** A name for this device in the list ("iPhone", "Android", "Windows – Chrome"). */
export function guessDeviceName(ua: string): string {
    const device = /iPad/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua)) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Gerät';
    const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
    return device === 'iPhone' || device === 'iPad' || !browser ? device : `${device} – ${browser}`;
}

/** The VAPID key (base64url) as the push manager wants it. */
export function keyBytes(base64url: string): Uint8Array {
    const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64url.length % 4)) % 4);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

/** Whether a subscription was made with this key (after new keys it must be renewed). */
export function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
    if (!a) return false;
    const x = new Uint8Array(a);
    return x.length === b.length && x.every((v, i) => v === b[i]);
}
