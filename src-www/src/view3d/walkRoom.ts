/**
 * Rundgang: the storey and room the walker is in. The view shows the room
 * labels of that storey, and the room the walker stands in at the top of the
 * screen (its label beside the camera could not be seen or tapped).
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { create } from 'zustand';
import type { Floor } from '../model/types';
import { detectRooms } from '../geometry/rooms';
import { pointInPolygon } from '../geometry/vec';
import { walkerPos } from './walkOpen';

export const useWalkRoom = create<{ floorId: string | null; room: number | null }>(() => ({ floorId: null, room: null }));

/** Height of the room labels above the floor while walking (a little below the eyes). */
export const WALK_LABEL_HEIGHT = 1.3;

/**
 * The storey whose floor is the highest one at or below the walker's feet
 * (a little margin for floor coverings and stair steps), and the room there.
 */
export function walkPlace(floors: { floor: Floor; elevation: number }[], rooms: (i: number) => ReturnType<typeof detectRooms>, x: number, y: number, z: number) {
    let best = -1;
    floors.forEach((f, i) => {
        if (f.floor.kind === 'outdoor') return;
        if (f.elevation <= y + 0.4 && (best < 0 || f.elevation > floors[best].elevation)) best = i;
    });
    if (best < 0) return { floorId: null, room: null };
    const list = rooms(best);
    const room = list.findIndex(r => r.meta && pointInPolygon([x, z], r.polygon));
    return { floorId: floors[best].floor.id, room: room < 0 ? null : room };
}

/** Inside the canvas while walking: keeps useWalkRoom up to date (a few times per second). */
export function WalkRoomTracker({ floors }: { floors: { floor: Floor; elevation: number }[] }) {
    const rooms = useMemo(() => floors.map(f => detectRooms(f.floor)), [floors]);
    const last = useRef(-1);
    useFrame(({ clock }) => {
        if (!walkerPos.active || clock.elapsedTime - last.current < 0.25) return;
        last.current = clock.elapsedTime;
        const next = walkPlace(floors, i => rooms[i], walkerPos.x, walkerPos.y, walkerPos.z);
        const cur = useWalkRoom.getState();
        if (next.floorId !== cur.floorId || next.room !== cur.room) useWalkRoom.setState(next);
    });
    return null;
}
