/**
 * What shows while the app starts (which step it is at), the screen when
 * ioBroker cannot be reached (with automatic retry), and the notice while a
 * running connection is lost.
 */
import { useEffect, useState } from 'react';
import { probeServer, useConnection, type ConnectError } from '../iobroker/connect';
import { useAssetLoading } from '../assets/assetStore';

const LOGO = './icons/logo.svg';

export function BootScreen({ step }: { step: string }) {
    return (
        <div className="boot-screen">
            <img src={LOGO} alt="" />
            <div className="boot-name">vis-3d</div>
            <div className="boot-step">{step}</div>
            <div className="boot-bar">
                <div />
            </div>
        </div>
    );
}

/** ioBroker was expected but did not answer: say so, try again by itself, offer the demo. */
export function ConnectFailed({ error }: { error: ConnectError }) {
    const [attempt, setAttempt] = useState(0);
    const wait = Math.min(60, 10 + attempt * 10);
    const [left, setLeft] = useState(wait);
    const [checking, setChecking] = useState(false);

    useEffect(() => {
        setLeft(wait);
        const t = setInterval(() => setLeft(l => Math.max(0, l - 1)), 1000);
        return () => clearInterval(t);
    }, [wait, attempt]);

    useEffect(() => {
        if (left > 0) return;
        void retry();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [left]);

    async function retry() {
        setChecking(true);
        // reload only once the server answers again (the page itself comes from the app cache)
        const probe = error.kind === 'unreachable' ? await probeServer() : 'ok';
        if (probe === 'unreachable') {
            setChecking(false);
            setAttempt(a => a + 1);
            return;
        }
        location.reload();
    }

    const demo = () => {
        const p = new URLSearchParams(location.search);
        p.delete('host');
        p.set('demo', '');
        location.search = p.toString().replace(/demo=(&|$)/, 'demo$1');
    };

    return (
        <div className="boot-screen failed" role="alert">
            <img src={LOGO} alt="" />
            <div className="boot-name">Keine Verbindung zu ioBroker</div>
            <div className="boot-reason">{error.message}</div>
            <div className="boot-step">{checking ? 'Prüfe Verbindung …' : `Neuer Versuch in ${left} s`}</div>
            <div className="boot-actions">
                <button className="primary" disabled={checking} onClick={() => void retry()}>
                    Jetzt erneut versuchen
                </button>
                <button onClick={demo}>Demo ansehen</button>
            </div>
        </div>
    );
}

/** A notice at the top while the connection to ioBroker is lost (after a short grace time, so a blip does not flash). */
export function ConnectionLost() {
    const live = useConnection(s => s.backend?.kind === 'iobroker');
    const connected = useConnection(s => s.connected);
    const [show, setShow] = useState(false);
    useEffect(() => {
        if (!live || connected) return setShow(false);
        const t = setTimeout(() => setShow(true), 3000);
        return () => clearTimeout(t);
    }, [live, connected]);
    if (!show) return null;
    return (
        <div className="connection-lost" role="status">
            <span className="spinner" /> Verbindung zu ioBroker unterbrochen – verbinde neu …
        </div>
    );
}

/**
 * At the bottom edge while 3D models are still being read (after the view
 * is already up): how many of how many, with a bar; afterwards briefly how
 * many could not be read.
 */
export function ModelLoading() {
    const { pending, done, total, failed } = useAssetLoading();
    const [show, setShow] = useState(false);
    const [failNote, setFailNote] = useState(0);
    useEffect(() => {
        if (pending > 0) {
            // only for loading that takes a moment, so a single quick model does not flash
            const t = setTimeout(() => setShow(true), 400);
            return () => clearTimeout(t);
        }
        setShow(false);
        if (failed > 0) {
            setFailNote(failed);
            const t = setTimeout(() => setFailNote(0), 8000);
            return () => clearTimeout(t);
        }
    }, [pending > 0, failed]);
    if (show && pending > 0)
        return (
            <div className="model-loading" role="status">
                <span className="spinner" />
                <span>
                    Lade 3D-Modelle · {done} von {total}
                </span>
                <span className="model-loading-bar">
                    <span style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
                </span>
            </div>
        );
    if (failNote)
        return (
            <div className="model-loading failed" role="status" onClick={() => setFailNote(0)}>
                ⚠ {failNote === 1 ? '1 Modell konnte' : `${failNote} Modelle konnten`} nicht geladen werden
            </div>
        );
    return null;
}
