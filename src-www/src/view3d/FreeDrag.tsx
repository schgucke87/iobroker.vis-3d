import { forwardRef, useImperativeHandle, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useEditor } from '../model/store';

export interface FreeDragHandle {
    /**
     * Starts dragging objects of the active floor over a horizontal plane at height `level` (world y),
     * following the mouse until it is released. Returns false if the pointer does not hit the plane.
     */
    start(ids: string[], level: number, clientX: number, clientY: number, onEnd?: () => void): boolean;
}

/**
 * Free moving in 3D: the objects follow the mouse over the floor (plan x/y),
 * snapping to the grid unless Shift is held. One undo step per drag.
 */
export const FreeDrag = forwardRef<FreeDragHandle, { grid: number; snap: boolean }>(function FreeDrag({ grid, snap }, ref) {
    const camera = useThree(s => s.camera);
    const gl = useThree(s => s.gl);
    const props = useRef({ grid, snap });
    props.current = { grid, snap };

    useImperativeHandle(ref, () => ({
        start(ids, level, clientX, clientY, onEnd) {
            const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -level);
            const raycaster = new THREE.Raycaster();
            const hit = (x: number, y: number) => {
                const r = gl.domElement.getBoundingClientRect();
                raycaster.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera);
                return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
            };
            const start = hit(clientX, clientY);
            if (!start) return false;
            const st = useEditor.getState();
            const floor = st.project.floors.find(f => f.id === st.activeFloorId);
            if (!floor) return false;
            const origins = ids.map(id => ({ id, x: floor.objects[id]?.x ?? 0, y: floor.objects[id]?.y ?? 0 }));
            st.beginGesture();
            let moved = false;
            const move = (ev: PointerEvent) => {
                const p = hit(ev.clientX, ev.clientY);
                if (!p) return;
                let dx = p.x - start.x;
                let dy = p.z - start.z;
                if (!moved && Math.hypot(dx, dy) < 0.01) return;
                moved = true;
                const g = props.current.snap && !ev.shiftKey ? props.current.grid : 0;
                if (g) {
                    // snap the grabbed (first) object to the grid; the others keep their distance to it
                    dx = Math.round((origins[0].x + dx) / g) * g - origins[0].x;
                    dy = Math.round((origins[0].y + dy) / g) * g - origins[0].y;
                }
                useEditor.getState().editFloor(f => {
                    for (const o of origins) {
                        const obj = f.objects[o.id];
                        if (obj) {
                            obj.x = o.x + dx;
                            obj.y = o.y + dy;
                        }
                    }
                });
            };
            const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                window.removeEventListener('pointercancel', up);
                useEditor.getState().endGesture();
                onEnd?.();
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
            return true;
        },
    }));
    return null;
});
