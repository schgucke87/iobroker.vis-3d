/**
 * Camera pictures in menus (labels, object menus, favourites): from the
 * cameras adapter (a new picture every few seconds over the ioBroker
 * connection), an MJPEG stream, or a picture URL that is reloaded. Tapping
 * the picture shows it large.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { MenuItem } from '../model/types';
import { useConnection } from '../iobroker/connect';

export const DEFAULT_CAMERA_INSTANCE = 'cameras.0';
const MIN_INTERVAL = 0.5;

/** Appends a cache-busting parameter, so every request fetches a new picture. */
export function freshUrl(url: string, now = Date.now()): string {
    const hash = url.indexOf('#');
    const base = hash >= 0 ? url.slice(0, hash) : url;
    return `${base}${base.includes('?') ? '&' : '?'}_ts=${now}`;
}

/** Plain http pictures cannot be shown on a page served over https (the browser blocks them). */
export const blockedAsMixedContent = (url: string | undefined) =>
    !!url && typeof location !== 'undefined' && location.protocol === 'https:' && /^http:\/\//i.test(url.trim());

/** The camera's current picture (data or object URL, or the stream URL) and an error text. */
function useCameraPicture(i: MenuItem, width: number, active: boolean): { src: string | null; error: string | null; stream: boolean } {
    const backend = useConnection(s => s.backend);
    const [src, setSrc] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const source = i.camSource ?? 'cameras';
    const interval = Math.max(MIN_INTERVAL, i.camInterval ?? 2) * 1000;
    const instance = i.camInstance?.trim() || DEFAULT_CAMERA_INSTANCE;
    const name = i.camName?.trim() ?? '';
    const url = i.camUrl?.trim() ?? '';
    // request about the shown size (in steps, so resizing does not refetch all the time)
    const reqWidth = Math.min(1920, Math.max(160, Math.ceil(width / 160) * 160));

    useEffect(() => {
        setSrc(null);
        setError(null);
        if (!active) return;
        if (source === 'mjpeg') {
            if (!url) setError('Keine Stream-URL eingetragen');
            else if (blockedAsMixedContent(url)) setError('http-Stream auf einer https-Seite wird vom Browser blockiert');
            else setSrc(url);
            return;
        }
        let alive = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const next = () => {
            if (alive) timer = setTimeout(load, document.hidden ? Math.max(interval, 5000) : interval);
        };
        const load = async () => {
            if (!alive) return;
            if (document.hidden) return next();
            try {
                let pic: string;
                if (source === 'snapshot') {
                    if (!url) throw new Error('Keine Bild-URL eingetragen');
                    if (blockedAsMixedContent(url)) throw new Error('http-Bild auf einer https-Seite wird vom Browser blockiert');
                    pic = freshUrl(url);
                    // load it first, so the old picture stays until the new one is there
                    await new Promise<void>((resolve, reject) => {
                        const img = new Image();
                        img.onload = () => resolve();
                        img.onerror = () => reject(new Error('Bild nicht erreichbar'));
                        img.src = pic;
                    });
                } else {
                    if (!name) throw new Error('Keine Kamera gewählt');
                    if (!backend?.cameraImage) throw new Error('Keine ioBroker-Verbindung');
                    pic = await backend.cameraImage(instance, name, reqWidth);
                }
                if (!alive) return;
                setSrc(pic);
                setError(null);
            } catch (e) {
                if (alive) setError(e instanceof Error ? e.message : String(e));
            }
            next();
        };
        void load();
        return () => {
            alive = false;
            clearTimeout(timer);
        };
    }, [active, source, url, instance, name, interval, reqWidth, backend]);
    return { src, error, stream: source === 'mjpeg' };
}

/** The picture itself; a stream is cut off when it is no longer shown (it would keep loading otherwise). */
function CameraImage({ src, stream, alt, style }: { src: string | null; stream: boolean; alt: string; style?: CSSProperties }) {
    const ref = useRef<HTMLImageElement>(null);
    useEffect(() => {
        const img = ref.current;
        return () => {
            if (stream && img) img.src = '';
        };
    }, [stream, src]);
    if (!src) return null;
    return <img ref={ref} src={src} alt={alt} draggable={false} style={style} />;
}

export function CameraTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const box = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(320);
    const [big, setBig] = useState(false);
    useEffect(() => {
        const el = box.current;
        if (!el) return;
        const ro = new ResizeObserver(() => setWidth(el.clientWidth * (window.devicePixelRatio || 1)));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const { src, error, stream } = useCameraPicture(i, width, !big);
    return (
        <div ref={box} className="menu-item mi-camera" onClick={() => live && setBig(true)} title={live ? 'Groß anzeigen' : undefined}>
            <CameraImage src={src} stream={stream} alt={i.label} />
            {!src && <div className="mi-camera-empty">{error ?? 'lädt …'}</div>}
            {src && error && <div className="mi-camera-error">⚠ {error}</div>}
            {(i.label || i.icon) && (
                <span className="mi-camera-label">
                    {i.icon && <span className="mi-icon">{i.icon}</span>}
                    {i.label}
                </span>
            )}
            {big && <CameraLightbox item={i} onClose={() => setBig(false)} />}
        </div>
    );
}

function CameraLightbox({ item, onClose }: { item: MenuItem; onClose: () => void }) {
    const { src, error, stream } = useCameraPicture(item, Math.min(1920, window.innerWidth * (window.devicePixelRatio || 1)), true);
    useEffect(() => {
        const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [onClose]);
    return createPortal(
        <div
            className="camera-lightbox"
            onClick={e => {
                e.stopPropagation();
                onClose();
            }}
        >
            <div className="camera-lightbox-head">
                <strong>
                    {item.icon} {item.label}
                </strong>
                <button onClick={onClose}>✕ Schließen</button>
            </div>
            <CameraImage src={src} stream={stream} alt={item.label} />
            {!src && <div className="mi-camera-empty">{error ?? 'lädt …'}</div>}
        </div>,
        document.body,
    );
}
