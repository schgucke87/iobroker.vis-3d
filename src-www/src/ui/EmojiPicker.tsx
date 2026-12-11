import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { EMOJI_CATEGORIES, searchEmojis } from './emojiData';

const RECENT_KEY = 'vis3d.recentEmojis';
const RECENT_MAX = 16;

function loadRecent(): string[] {
    try {
        const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
        return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
    } catch {
        return [];
    }
}
function remember(e: string) {
    try {
        localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...loadRecent().filter(x => x !== e)].slice(0, RECENT_MAX)));
    } catch {
        /* storage blocked: no recent list */
    }
}

export interface EmojiInputProps {
    value: string | undefined;
    /** undefined: back to the default (empty field). */
    onChange: (v: string | undefined) => void;
    /** The default symbol, shown greyed in the empty field. */
    placeholder?: string;
    /** Symbols offered first (e.g. those that suit the field). */
    suggest?: string[];
    /** Offers "no symbol": the value stored for it (shown as ∅ in the field). */
    noneValue?: string;
    className?: string;
    inputStyle?: CSSProperties;
    title?: string;
    maxLength?: number;
}

/** A symbol field: free text (an emoji), plus a button that opens the emoji picker. */
export function EmojiInput({ value, onChange, placeholder, suggest, noneValue, className, inputStyle, title, maxLength = 8 }: EmojiInputProps) {
    const [open, setOpen] = useState(false);
    const btn = useRef<HTMLButtonElement>(null);
    const none = noneValue !== undefined && value === noneValue;
    return (
        <span className={`emoji-input${className ? ` ${className}` : ''}`}>
            <input
                value={none ? '∅' : (value ?? '')}
                placeholder={placeholder}
                maxLength={maxLength}
                title={title ?? 'Symbol (Emoji) – eintippen oder rechts auswählen'}
                style={inputStyle}
                onChange={e => {
                    const v = e.target.value.trim();
                    onChange(noneValue !== undefined && v === '∅' ? noneValue : v || undefined);
                }}
            />
            <button ref={btn} type="button" className={`emoji-btn${open ? ' active' : ''}`} title="Symbol auswählen" aria-label="Symbol auswählen" onClick={() => setOpen(!open)}>
                😀
            </button>
            {open &&
                createPortal(
                    <EmojiPopover
                        anchor={btn.current}
                        current={none ? undefined : value}
                        suggest={suggest}
                        allowNone={noneValue !== undefined}
                        onPick={e => {
                            remember(e);
                            onChange(e);
                            setOpen(false);
                        }}
                        onNone={() => {
                            onChange(noneValue);
                            setOpen(false);
                        }}
                        onDefault={() => {
                            onChange(undefined);
                            setOpen(false);
                        }}
                        onClose={() => setOpen(false)}
                    />,
                    document.body,
                )}
        </span>
    );
}

const W = 312;
const H = 340;

function EmojiPopover({
    anchor,
    current,
    suggest,
    allowNone,
    onPick,
    onNone,
    onDefault,
    onClose,
}: {
    anchor: HTMLElement | null;
    current: string | undefined;
    suggest?: string[];
    allowNone: boolean;
    onPick: (e: string) => void;
    onNone: () => void;
    onDefault: () => void;
    onClose: () => void;
}) {
    const box = useRef<HTMLDivElement>(null);
    const search = useRef<HTMLInputElement>(null);
    const [query, setQuery] = useState('');
    const recent = useMemo(loadRecent, []);
    // the recently used first, then those that suit the field
    const top = useMemo(() => [...new Set([...recent.slice(0, 8), ...(suggest ?? [])])].slice(0, 30), [suggest, recent]);
    const [cat, setCat] = useState<string>(top.length ? 'top' : EMOJI_CATEGORIES[0].id);
    const [pos, setPos] = useState<CSSProperties>({ visibility: 'hidden' });
    const sheet = window.innerWidth < 520;

    // beside the button, inside the window (above it when there is no room below); a sheet at the bottom on phones
    useLayoutEffect(() => {
        if (sheet || !anchor) return setPos({});
        const r = anchor.getBoundingClientRect();
        const left = Math.max(8, Math.min(r.right - W, window.innerWidth - W - 8));
        const below = window.innerHeight - r.bottom - 8;
        const topPx = below >= H || below >= r.top ? r.bottom + 4 : Math.max(8, r.top - H - 4);
        setPos({ left, top: Math.min(topPx, window.innerHeight - H - 8) });
    }, [anchor, sheet]);

    // straight into the search with a keyboard (not on touch screens: the keyboard would cover the picker)
    useEffect(() => {
        if (sheet || window.matchMedia?.('(pointer: coarse)').matches) return;
        const t = setTimeout(() => search.current?.focus(), 0);
        return () => clearTimeout(t);
    }, [sheet]);

    useEffect(() => {
        const down = (e: PointerEvent) => {
            const t = e.target as Node;
            if (box.current?.contains(t) || anchor?.contains(t)) return;
            onClose();
        };
        // Escape closes the picker only, not the dialog around it
        const key = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            onClose();
        };
        document.addEventListener('pointerdown', down, true);
        window.addEventListener('keydown', key, true);
        return () => {
            document.removeEventListener('pointerdown', down, true);
            window.removeEventListener('keydown', key, true);
        };
    }, [anchor, onClose]);

    const found = query.trim() ? searchEmojis(query) : null;
    const list = found ?? (cat === 'top' ? top : (EMOJI_CATEGORIES.find(c => c.id === cat)?.items.map(i => i.e) ?? []));
    // a typed emoji that is not in the list can still be taken
    const typed = query.trim() && !/^[\p{L}\p{N}\s]+$/u.test(query.trim()) ? query.trim() : null;

    return (
        <div ref={box} className={`emoji-pop${sheet ? ' sheet' : ''}`} style={pos} role="dialog" aria-label="Symbol auswählen">
            <input
                className="emoji-search"
                value={query}
                placeholder="Suchen: licht, tür, wasser …"
                ref={search}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={e => {
                    if (e.key === 'Enter' && (found?.[0] || typed)) onPick(typed ?? found![0]);
                }}
            />
            {!found && (
                <div className="emoji-cats">
                    {top.length > 0 && (
                        <button type="button" className={cat === 'top' ? 'active' : ''} title="Vorschläge und zuletzt verwendet" onClick={() => setCat('top')}>
                            🕘
                        </button>
                    )}
                    {EMOJI_CATEGORIES.map(c => (
                        <button key={c.id} type="button" className={cat === c.id ? 'active' : ''} title={c.name} onClick={() => setCat(c.id)}>
                            {c.icon}
                        </button>
                    ))}
                </div>
            )}
            <div className="emoji-head">{found ? (found.length ? `${found.length} gefunden` : 'Nichts gefunden') : cat === 'top' ? 'Vorschläge & zuletzt verwendet' : EMOJI_CATEGORIES.find(c => c.id === cat)?.name}</div>
            <div className="emoji-grid">
                {typed && !list.includes(typed) && (
                    <button type="button" title="Eingegebenes Symbol übernehmen" onClick={() => onPick(typed)}>
                        {typed}
                    </button>
                )}
                {list.map(e => (
                    <button key={e} type="button" className={e === current ? 'active' : ''} onClick={() => onPick(e)}>
                        {e}
                    </button>
                ))}
            </div>
            <div className="emoji-foot">
                <button type="button" onClick={onDefault} title="Eigenes Symbol entfernen">
                    ↺ Standard
                </button>
                {allowNone && (
                    <button type="button" onClick={onNone}>
                        ∅ Kein Symbol
                    </button>
                )}
                <button type="button" className="emoji-close" onClick={onClose}>
                    Schließen
                </button>
            </div>
        </div>
    );
}
