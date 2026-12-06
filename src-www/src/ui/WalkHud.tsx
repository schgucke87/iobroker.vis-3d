/** Controls shown while walking through the house: joystick (touch), how to move, Esc ends the walk. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '../model/store';
import { walkInput } from '../view3d/Walker';
import { useWalkRoom } from '../view3d/walkRoom';
import { RoomLabel } from '../view3d/FloorModel';
import { detectRooms } from '../geometry/rooms';

const RANGE = 46;

/** The room the walker stands in, at the top of the screen: its values, and tapped its menu. */
function WalkRoomChip({ interactive }: { interactive: boolean }) {
    const { floorId, room } = useWalkRoom();
    const floor = useEditor(s => s.project.floors.find(f => f.id === floorId));
    const rooms = useMemo(() => (floor ? detectRooms(floor) : []), [floor]);
    const r = room !== null ? rooms[room] : undefined;
    if (!r?.meta) return null;
    return (
        <div className="walk-room">
            <RoomLabel room={r} interactive={interactive} />
        </div>
    );
}

export function WalkHud({ interactive = false }: { interactive?: boolean }) {
    const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
    useEffect(() => {
        const key = (e: KeyboardEvent) => e.key === 'Escape' && useEditor.getState().setWalk(false);
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, []);
    return (
        <>
            <WalkRoomChip interactive={interactive} />
            {touch && (
                <>
                    <Joystick side="left" onMove={(x, y) => ((walkInput.x = x), (walkInput.y = y))} />
                    <Joystick side="right" onMove={(x, y) => ((walkInput.lookX = x), (walkInput.lookY = y))} />
                </>
            )}
            <div className={`walk-hint ${touch ? 'touch' : ''}`}>
                {touch ? 'Linker Joystick: gehen (ganz außen: rennen) · rechter Joystick oder Ziehen: umsehen' : 'W A S D / Pfeiltasten: gehen · Umschalt: rennen · Leertaste: springen · Ziehen: umsehen · Esc: beenden'}
            </div>
        </>
    );
}

function Joystick({ side, onMove }: { side: 'left' | 'right'; onMove: (x: number, y: number) => void }) {
    const [knob, setKnob] = useState<[number, number]>([0, 0]);
    const base = useRef<HTMLDivElement>(null);
    const active = useRef<number | null>(null);
    const move = (e: React.PointerEvent) => {
        const r = base.current!.getBoundingClientRect();
        let dx = e.clientX - (r.left + r.width / 2);
        let dy = e.clientY - (r.top + r.height / 2);
        const len = Math.hypot(dx, dy);
        if (len > RANGE) {
            dx *= RANGE / len;
            dy *= RANGE / len;
        }
        setKnob([dx, dy]);
        onMove(dx / RANGE, -dy / RANGE);
    };
    const end = () => {
        active.current = null;
        setKnob([0, 0]);
        onMove(0, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => end, []);
    return (
        <div
            ref={base}
            className={`walk-joystick ${side}`}
            onPointerDown={e => {
                active.current = e.pointerId;
                e.currentTarget.setPointerCapture(e.pointerId);
                move(e);
            }}
            onPointerMove={e => active.current === e.pointerId && move(e)}
            onPointerUp={end}
            onPointerCancel={end}
        >
            <div className="walk-knob" style={{ transform: `translate(${knob[0]}px, ${knob[1]}px)` }} />
        </div>
    );
}
