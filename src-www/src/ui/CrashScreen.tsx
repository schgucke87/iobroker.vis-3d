/**
 * Instead of a black or empty page: when the app crashes (an error while
 * drawing the interface) or the browser takes the 3D graphics away (WebGL
 * context lost, usually too little graphics memory), say so and show the
 * error, so it can be passed on.
 */
import { Component, type ReactNode } from 'react';
import { create } from 'zustand';

/** Set when the 3D graphics were lost (see Scene3D). */
export const useGraphicsLost = create<{ lost: boolean }>(() => ({ lost: false }));

function Report({ title, text, details }: { title: string; text: string; details?: string }) {
    return (
        <div className="crash-screen" role="alert">
            <div className="crash-card">
                <h2>{title}</h2>
                <p>{text}</p>
                {details && <pre>{details}</pre>}
                <div className="crash-actions">
                    <button className="primary" onClick={() => location.reload()}>
                        Neu laden
                    </button>
                    {details && (
                        <button onClick={() => void navigator.clipboard?.writeText(`${title}\n${details}`).catch(() => {})}>Fehlertext kopieren</button>
                    )}
                </div>
            </div>
        </div>
    );
}

export class CrashBoundary extends Component<{ children: ReactNode }, { error: Error | null; stack?: string }> {
    state = { error: null as Error | null, stack: undefined as string | undefined };
    static getDerivedStateFromError(error: Error) {
        return { error };
    }
    componentDidCatch(error: Error, info: { componentStack?: string | null }) {
        console.error('vis-3d ist abgestürzt', error, info.componentStack);
        this.setState({ stack: info.componentStack ?? undefined });
    }
    render() {
        const { error, stack } = this.state;
        if (!error) return this.props.children;
        const details = [`${error.name}: ${error.message}`, error.stack?.split('\n').slice(1, 8).join('\n'), stack?.trim().split('\n').slice(0, 8).join('\n')]
            .filter(Boolean)
            .join('\n\n');
        return <Report title="Die App ist abgestürzt" text="Bitte den Fehlertext kopieren und weitergeben – damit lässt sich der Fehler finden." details={details} />;
    }
}

/** Shown over the view when the browser dropped the 3D graphics. */
export function GraphicsLost() {
    const lost = useGraphicsLost(s => s.lost);
    if (!lost) return null;
    return (
        <Report
            title="3D-Grafik verloren"
            text="Der Browser hat die 3D-Grafik beendet (WebGL-Kontext verloren) – meist ist der Grafikspeicher des Geräts voll, z. B. durch viele oder große Modelle. In den Einstellungen unter „Bedienung & Grafik“ hilft eine niedrigere Qualität."
        />
    );
}
