import { create } from 'zustand';

/**
 * Web app support: registers the service worker (browsers only allow it on
 * HTTPS or localhost) and keeps the browser's install prompt, so the app
 * can offer an "install" button where the browser supports it.
 */
interface InstallPromptEvent extends Event {
    prompt(): Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const usePwa = create<{ installable: boolean; standalone: boolean }>(() => ({
    installable: false,
    standalone: typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches,
}));

let deferred: InstallPromptEvent | null = null;

export function initPwa() {
    if ('serviceWorker' in navigator && window.isSecureContext && !import.meta.env.DEV) {
        void navigator.serviceWorker.register('./sw.js').catch(e => console.warn('Service worker nicht registriert', e));
    }
    window.addEventListener('beforeinstallprompt', e => {
        e.preventDefault();
        deferred = e as InstallPromptEvent;
        usePwa.setState({ installable: true });
    });
    window.addEventListener('appinstalled', () => {
        deferred = null;
        usePwa.setState({ installable: false });
    });
}

export async function installApp() {
    if (!deferred) return;
    await deferred.prompt();
    await deferred.userChoice;
    deferred = null;
    usePwa.setState({ installable: false });
}
