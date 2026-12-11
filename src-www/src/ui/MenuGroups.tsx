/**
 * Widgets grouped by theme: a group (frame with heading, summary and an
 * optional "Alle aus"), a folder (a tile opening its widgets as a popup) and
 * a heading over the widgets below it.
 */
import { useState } from 'react';
import type { MenuItem } from '../model/types';
import { setStateValue, useConnection } from '../iobroker/connect';
import { childRows, dissolveGroup, fitGroup, groupStats, groupSummary, groupSwitches, isContainer, moveIntoGroup, sendOutOfGroup } from '../model/menuGroups';
import { normalizeValue } from '../iobroker/backend';
import { MenuCell, useObjectMenu } from './ObjectMenu';
import { MenuDesigner } from './MenuDesigner';

/** The summary text of the widgets inside (a string, so the tile only renders when it changes). */
function useSummary(i: MenuItem, compact: boolean): { text: string; on: number } {
    const text = useConnection(s => (i.groupSummary === false ? '' : groupSummary(groupStats(i.children, id => s.values[id]?.val), compact)));
    const on = useConnection(s => groupStats(i.children, id => s.values[id]?.val).on);
    return { text, on };
}

/** All switches inside off (numbers to 0, the rest to false). */
function allOff(i: MenuItem) {
    const values = useConnection.getState().values;
    for (const sw of groupSwitches(i.children)) {
        const cur = values[sw.stateId!]?.val;
        if (normalizeValue(cur) > 0) void setStateValue(sw.stateId!, typeof cur === 'number' ? 0 : false);
    }
}

function AllOffButton({ i, live, on, iconOnly }: { i: MenuItem; live: boolean; on: number; iconOnly?: boolean }) {
    if (!i.groupAllOff || !groupSwitches(i.children).length) return null;
    return (
        <button
            className="mi-group-off"
            disabled={!on}
            title="Alle Schalter dieser Gruppe ausschalten"
            onClick={e => {
                e.stopPropagation();
                if (live) allOff(i);
            }}
        >
            {iconOnly ? '⏻' : '⏻ Alle aus'}
        </button>
    );
}

export function GroupTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const { text, on } = useSummary(i, i.w < 3);
    const children = i.children ?? [];
    return (
        <div className={`menu-item mi-group${i.groupTight ? ' tight' : ''}`}>
            <div className="mi-group-head">
                <span className="mi-group-title">
                    {i.icon && <span className="mi-icon">{i.icon}</span>}
                    {i.label}
                </span>
                {text && <span className="mi-group-sum">{text}</span>}
                <AllOffButton i={i} live={live} on={on} />
            </div>
            {children.length ? (
                <div className="menu-grid mi-group-grid" style={{ gridTemplateColumns: `repeat(${i.w}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${childRows(children)}, minmax(0, 1fr))` }}>
                    {children.map(c => (
                        <MenuCell key={c.id} item={c} live={live} />
                    ))}
                </div>
            ) : (
                <div className="mi-group-empty">Leere Gruppe – im Designer Widgets hineinlegen</div>
            )}
        </div>
    );
}

export function FolderTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const { text, on } = useSummary(i, true);
    const children = i.children ?? [];
    const open = (e: React.MouseEvent) => {
        if (!live) return;
        useObjectMenu.setState({ open: { menu: { title: i.label, icon: i.icon, cols: i.childCols ?? 3, items: children }, x: e.clientX, y: e.clientY } });
    };
    return (
        <div
            className={`menu-item mi-folder ${on ? 'on' : ''} ${i.w > 1 ? 'wide' : ''}`}
            style={i.color ? ({ '--accent-item': i.color } as React.CSSProperties) : undefined}
            role="button" tabIndex={0} onClick={open} onKeyDown={e => e.key === 'Enter' && (e.currentTarget as HTMLElement).click()}>
            <span className="mi-folder-icon">{i.icon ?? '📁'}</span>
            <span className="mi-folder-text">
                <b>{i.label}</b>
                <span>{text || `${children.length} Widget${children.length === 1 ? '' : 's'}`}</span>
            </span>
            {i.w > 1 && <AllOffButton i={i} live={live} on={on} iconOnly={i.w < 3} />}
            <span className="mi-folder-more" aria-hidden>
                ›
            </span>
        </div>
    );
}

export function HeadingTile({ item: i }: { item: MenuItem }) {
    return (
        <div className="menu-item mi-heading">
            <span>
                {i.icon && <span className="mi-icon">{i.icon}</span>}
                {i.label}
            </span>
        </div>
    );
}

// ---------------------------------------------------------------- designer

/**
 * Group / folder in the designer: how it is shown, its widgets (designed in a
 * designer of their own), widgets of the menu moved in, dissolving it.
 */
export function GroupItemProps({
    item: i,
    onChange,
    siblings,
    cols,
    onItems,
}: {
    item: MenuItem;
    onChange: (p: Partial<MenuItem>) => void;
    siblings: MenuItem[];
    cols: number;
    onItems: (items: MenuItem[]) => void;
}) {
    const [design, setDesign] = useState(false);
    const [pick, setPick] = useState<string[]>([]);
    const folder = i.kind === 'folder';
    const children = i.children ?? [];
    const inner = folder ? (i.childCols ?? 3) : i.w;
    const others = siblings.filter(s => s.id !== i.id && !isContainer(s));
    return (
        <>
            <label className="field compact">
                <span>Darstellung</span>
                <select
                    value={i.kind}
                    onChange={e => {
                        if (e.target.value === 'folder') onChange({ kind: 'folder', childCols: Math.max(2, i.w), w: Math.min(2, i.w), h: 1 });
                        else onChange(fitGroup({ ...i, kind: 'group' }, Math.min(cols, i.childCols ?? 3)));
                    }}
                >
                    <option value="group">Gruppe – Rahmen mit Überschrift, Widgets sichtbar</option>
                    <option value="folder">Ordner – Kachel, öffnet die Widgets als Popup</option>
                </select>
            </label>
            <div className="row">
                <button className="primary" onClick={() => setDesign(true)}>
                    ✎ Inhalt gestalten ({children.length})
                </button>
            </div>
            {!folder && (
                <label className="field check">
                    <input type="checkbox" checked={!!i.groupTight} onChange={e => onChange(fitGroup({ ...i, groupTight: e.target.checked || undefined }))} />
                    <span>Kompakt – keine eigene Zeile für die Überschrift (auch durch Kleinerziehen)</span>
                </label>
            )}
            <label className="field check">
                <input type="checkbox" checked={i.groupSummary !== false} onChange={e => onChange({ groupSummary: e.target.checked ? undefined : false })} />
                <span>Zusammenfassung (z. B. „2 von 5 an“, „Ø 21,4 °C“)</span>
            </label>
            <label className="field check">
                <input type="checkbox" checked={!!i.groupAllOff} onChange={e => onChange({ groupAllOff: e.target.checked || undefined })} />
                <span>Taste „Alle aus“ für die Schalter{folder ? ' (ab 2 Spalten Breite)' : ''}</span>
            </label>
            {others.length > 0 && (
                <details className="md-group-pick">
                    <summary>Widgets aus diesem Menü hineinlegen …</summary>
                    {others.map(o => (
                        <label key={o.id} className="field check">
                            <input type="checkbox" checked={pick.includes(o.id)} onChange={e => setPick(p => (e.target.checked ? [...p, o.id] : p.filter(x => x !== o.id)))} />
                            <span>
                                {o.icon ?? ''} {o.label || o.kind}
                            </span>
                        </label>
                    ))}
                    <button
                        disabled={!pick.length}
                        onClick={() => {
                            onItems(moveIntoGroup([...siblings], i.id, pick, cols));
                            setPick([]);
                        }}
                    >
                        ⤵ {pick.length || ''} hineinlegen
                    </button>
                </details>
            )}
            <div className="row">
                <button onClick={() => onItems(dissolveGroup(siblings, i.id, cols))} title="Die Widgets kommen zurück ins Menü, die Gruppe verschwindet">
                    {folder ? 'Ordner auflösen' : 'Gruppe auflösen'}
                </button>
            </div>
            <div className="hint-small">
                {folder
                    ? 'Der Ordner zeigt nur eine Kachel mit Zusammenfassung; antippen öffnet seine Widgets als Popup – spart Platz, gut fürs Handy. Widgets lassen sich auch direkt auf den Ordner ziehen.'
                    : 'Die Gruppe ist so breit wie ihr Rahmen; ihre Höhe richtet sich nach den Widgets darin (plus eine Zeile für die Überschrift, außer „Kompakt“ – dann teilen sich Überschrift und Widgets die Höhe). Auf schmalen Geräten rücken die Widgets innerhalb der Gruppe nach. Widgets lassen sich auch direkt in die Gruppe ziehen.'}
            </div>
            {design && (
                <MenuDesigner
                    heading={`${folder ? 'Ordner' : 'Gruppe'}: ${i.label}`}
                    maxCols={folder ? 6 : cols}
                    menu={{ title: i.label, icon: i.icon, cols: inner, items: children }}
                    onChange={m => {
                        const patch: Partial<MenuItem> = {};
                        if (m.title !== undefined) patch.label = m.title;
                        if ('icon' in m) patch.icon = m.icon;
                        if (m.items) patch.children = m.items;
                        if (m.cols !== undefined) {
                            if (folder) patch.childCols = m.cols;
                            else patch.w = m.cols;
                        }
                        onChange(folder ? patch : fitGroup({ ...i, ...patch }));
                    }}
                    onClose={() => setDesign(false)}
                    onSendOut={c => onItems(sendOutOfGroup(siblings, i.id, c.id, cols))}
                    sendOutLabel="Zurück ins Menü"
                />
            )}
        </>
    );
}
