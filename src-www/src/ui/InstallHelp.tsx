import { useState } from 'react';
import { installApp, usePwa } from '../pwa';

/**
 * "📱 App" in the viewer: installs directly where the browser offers it,
 * otherwise explains why not and how to get there on this device.
 */
export function InstallButton() {
    const installable = usePwa(st => st.installable);
    const standalone = usePwa(st => st.standalone);
    const [help, setHelp] = useState(false);
    if (standalone) return null;
    return (
        <>
            <button
                className="install-btn"
                onClick={() => (installable ? void installApp() : setHelp(true))}
                title={installable ? 'vis-3d als eigene App auf diesem Gerät installieren' : 'Wie vis-3d als App installiert wird'}
            >
                📱 {installable ? 'Als App installieren' : 'App'}
            </button>
            {help && <InstallHelp onClose={() => setHelp(false)} />}
        </>
    );
}

function InstallHelp({ onClose }: { onClose: () => void }) {
    const secure = window.isSecureContext;
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const edge = /Edg\//.test(ua);
    const origin = location.origin;
    const [copied, setCopied] = useState(false);
    const copy = () =>
        void navigator.clipboard
            ?.writeText(origin)
            .then(() => setCopied(true))
            .catch(() => undefined);
    return (
        <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
            <div className="modal install-help">
                <header>
                    <h2>vis-3d als App</h2>
                    <button onClick={onClose}>×</button>
                </header>
                <div className="install-body">
                    {ios ? (
                        <>
                            <p>
                                In Safari auf <b>Teilen</b> (□↑) tippen und <b>„Zum Home-Bildschirm“</b> wählen. vis-3d startet dann im Vollbild mit eigenem Symbol – das
                                klappt auch ohne HTTPS.
                            </p>
                        </>
                    ) : secure ? (
                        <>
                            <p>Diese Adresse ist sicher (HTTPS) – der Browser bietet die Installation an, sobald er alles geladen hat:</p>
                            <ul>
                                <li>
                                    <b>Android (Chrome):</b> Menü ⋮ → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“
                                </li>
                                <li>
                                    <b>Windows/macOS (Chrome, Edge):</b> das Installieren-Symbol rechts in der Adressleiste oder Menü → „App installieren“
                                </li>
                            </ul>
                            <p className="hint-small">Erscheint es nicht, die Seite einmal neu laden.</p>
                        </>
                    ) : (
                        <>
                            <p>
                                <b>Diese Adresse ist unverschlüsselt (HTTP).</b> Chrome und Edge installieren Web-Apps nur von sicheren Adressen (HTTPS) – deshalb wird
                                die Installation hier nicht angeboten. Drei Wege:
                            </p>
                            <ol>
                                <li>
                                    <b>Schnell, nur für dieses Gerät:</b> die Adresse in Chrome als sicher markieren.
                                    <br />
                                    <code>{edge ? 'edge' : 'chrome'}://flags/#unsafely-treat-insecure-origin-as-secure</code> in die Adressleiste eingeben, dort
                                    <br />
                                    <code className="origin">{origin}</code>{' '}
                                    <button className="small" onClick={copy}>
                                        {copied ? 'kopiert ✓' : 'kopieren'}
                                    </button>
                                    <br />
                                    eintragen, auf „Enabled“ stellen, Browser neu starten – danach bietet {edge ? 'Edge' : 'Chrome'} „App installieren“ an.
                                </li>
                                <li>
                                    <b>Dauerhaft für alle Geräte:</b> den ioBroker-web-Adapter über <b>HTTPS mit gültigem Zertifikat</b> erreichbar machen, z. B. mit dem
                                    ACME-Adapter (Let’s Encrypt) oder einem Reverse-Proxy. Ein selbst signiertes Zertifikat reicht nicht, solange es auf dem Gerät
                                    nicht als vertrauenswürdig installiert ist.
                                </li>
                                <li>
                                    <b>Ohne Installation:</b> Menü ⋮ → „Zum Startbildschirm hinzufügen“ legt eine Verknüpfung an (öffnet im Browser).
                                </li>
                            </ol>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
