import { useRef, useState } from 'react';
import { AI_PROVIDERS, MAX_AI_IMAGES, AiError, generateDesign, loadAiSettings, saveAiSettings, type AiDesign, type AiProvider, type AiSettings } from './ai';
import type { CadDoc } from './types';

const EXAMPLES = [
    'Nachttisch aus Eiche mit einer Schublade und runden Füßen',
    'Moderne Wandleuchte aus schwarzem Metall mit zylindrischem Schirm',
    'Blumenkübel aus Beton, 60 cm hoch, mit Buchsbaumkugel',
    'Schuhregal mit drei Böden, 80 cm breit',
];

/**
 * Describe an object (optionally with a photo or sketch) and let ChatGPT or
 * Gemini build it from editor shapes; "Ändern" applies a change to the
 * current model.
 */
export function AiPanel(props: { doc: CadDoc; onResult: (doc: CadDoc, design: AiDesign) => void; onClose: () => void }) {
    const [settings, setSettings] = useState<AiSettings>(loadAiSettings);
    const [prompt, setPrompt] = useState('');
    const [images, setImages] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [note, setNote] = useState<string | null>(null);
    const [showKey, setShowKey] = useState(!settings.key[settings.provider]);
    const abort = useRef<AbortController | null>(null);

    const update = (patch: Partial<AiSettings>) => {
        const next = { ...settings, ...patch };
        setSettings(next);
        saveAiSettings(next);
    };
    const p = settings.provider;
    const hasModel = props.doc.shapes.length > 0;

    const run = async (change: boolean) => {
        if (!prompt.trim()) return;
        setBusy(true);
        setError(null);
        setNote(null);
        abort.current = new AbortController();
        try {
            const { doc, design } = await generateDesign({ prompt: prompt.trim(), current: change ? props.doc : undefined, images }, settings, abort.current.signal);
            props.onResult(doc, design);
            setNote(design.note || `${doc.shapes.length} Teile erzeugt.`);
        } catch (e) {
            if ((e as Error).name !== 'AbortError') setError(e instanceof AiError ? e.message : String((e as Error).message ?? e));
        } finally {
            setBusy(false);
            abort.current = null;
        }
    };

    const pickImages = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.multiple = true;
        input.onchange = () => {
            const files = [...(input.files ?? [])].slice(0, MAX_AI_IMAGES);
            for (const f of files) {
                // downscale large photos: smaller uploads, the model needs no more detail
                const img = new Image();
                img.onload = () => {
                    const s = Math.min(1, 1024 / Math.max(img.width, img.height));
                    const c = document.createElement('canvas');
                    c.width = Math.round(img.width * s);
                    c.height = Math.round(img.height * s);
                    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
                    const url = c.toDataURL('image/jpeg', 0.85);
                    setImages(list => (list.length >= MAX_AI_IMAGES ? list : [...list, url]));
                    URL.revokeObjectURL(img.src);
                };
                img.src = URL.createObjectURL(f);
            }
        };
        input.click();
    };

    return (
        <div className="ai-panel">
            <div className="ai-head">
                <strong>✨ Mit KI erzeugen</strong>
                <span className="chips">
                    {(Object.keys(AI_PROVIDERS) as AiProvider[]).map(k => (
                        <button
                            key={k}
                            className={p === k ? 'active' : ''}
                            onClick={() => {
                                update({ provider: k });
                                setShowKey(!settings.key[k]);
                            }}
                        >
                            {AI_PROVIDERS[k].label}
                        </button>
                    ))}
                </span>
                <button className="small link" onClick={() => setShowKey(v => !v)}>
                    {showKey ? 'Einstellungen ausblenden' : '⚙ Schlüssel & Modell'}
                </button>
                <button className="ai-close" onClick={props.onClose} title="Schließen">
                    ×
                </button>
            </div>
            {showKey && (
                <div className="ai-settings">
                    <label className="field">
                        <span>API-Schlüssel</span>
                        <input
                            type="password"
                            autoComplete="off"
                            value={settings.key[p] ?? ''}
                            placeholder={p === 'openai' ? 'sk-…' : 'AIza…'}
                            onChange={e => update({ key: { ...settings.key, [p]: e.target.value.trim() || undefined } })}
                        />
                    </label>
                    <label className="field">
                        <span>Modell</span>
                        <input list={`ai-models-${p}`} value={settings.model[p]} onChange={e => update({ model: { ...settings.model, [p]: e.target.value.trim() } })} />
                        <datalist id={`ai-models-${p}`}>
                            {AI_PROVIDERS[p].models.map(m => (
                                <option key={m} value={m} />
                            ))}
                        </datalist>
                    </label>
                    <div className="hint-small">
                        Schlüssel erhältst du unter {AI_PROVIDERS[p].keyHint}. Er wird nur in diesem Browser gespeichert (nicht im Projekt) und direkt an{' '}
                        {p === 'openai' ? 'OpenAI' : 'Google'} geschickt; die Nutzung wird über dein Konto abgerechnet.
                    </div>
                </div>
            )}
            <textarea
                value={prompt}
                rows={3}
                placeholder={hasModel ? 'Was soll entstehen – oder was soll am aktuellen Modell geändert werden? z. B. „Beine 10 cm länger, Platte in Weiß“' : `Beschreibe das Objekt, z. B. „${EXAMPLES[0]}“`}
                onChange={e => setPrompt(e.target.value)}
                onKeyDown={e => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void run(hasModel && e.shiftKey);
                    e.stopPropagation(); // keep editor shortcuts (Entf, Strg+Z …) out of the text field
                }}
            />
            {!hasModel && !prompt && (
                <div className="ai-examples">
                    {EXAMPLES.map(x => (
                        <button key={x} className="small" onClick={() => setPrompt(x)}>
                            {x}
                        </button>
                    ))}
                </div>
            )}
            <div className="ai-actions">
                <button
                    onClick={pickImages}
                    disabled={busy || images.length >= MAX_AI_IMAGES}
                    title={`Fotos oder Skizzen als Vorlage mitschicken (bis zu ${MAX_AI_IMAGES}, z. B. von vorn, von der Seite und eine Skizze mit Maßen)`}
                >
                    📷 {images.length ? `Bild hinzufügen (${images.length}/${MAX_AI_IMAGES})` : 'Fotos/Skizzen'}
                </button>
                {images.map((url, i) => (
                    <span key={i} className="ai-thumb">
                        <img src={url} alt="" />
                        <button className="small link" title="Bild entfernen" onClick={() => setImages(list => list.filter((_, j) => j !== i))}>
                            ✕
                        </button>
                    </span>
                ))}
                <div className="spacer" />
                {busy ? (
                    <>
                        <span className="ai-busy">{AI_PROVIDERS[p].label} baut das Modell …</span>
                        <button onClick={() => abort.current?.abort()}>Abbrechen</button>
                    </>
                ) : (
                    <>
                        {hasModel && (
                            <button onClick={() => void run(true)} disabled={!prompt.trim()} title="Das aktuelle Modell nach der Beschreibung ändern (Strg+Umschalt+Enter)">
                                ✎ Ändern
                            </button>
                        )}
                        <button className="primary" onClick={() => void run(false)} disabled={!prompt.trim()} title={hasModel ? 'Neu erzeugen – ersetzt das aktuelle Modell (Strg+Enter)' : 'Erzeugen (Strg+Enter)'}>
                            ✨ {hasModel ? 'Neu erzeugen' : 'Erzeugen'}
                        </button>
                    </>
                )}
            </div>
            {error && <div className="warn">{error}</div>}
            {note && !error && <div className="hint-small">✓ {note} Mit „Rückgängig“ kommst du zum vorherigen Stand zurück.</div>}
        </div>
    );
}
