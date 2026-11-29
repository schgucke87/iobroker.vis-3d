import * as THREE from 'three';

/**
 * Follows the pointer over a horizontal plane at height `level` (world y)
 * until it is released: `onMove(dx, dz, event)` gets the offset from where
 * the drag started. Returns false when the pointer does not hit the plane.
 */
export function startPlaneDrag(opts: {
    camera: THREE.Camera;
    dom: HTMLElement;
    level: number;
    clientX: number;
    clientY: number;
    onMove: (dx: number, dz: number, ev: PointerEvent) => void;
    onEnd?: (moved: boolean) => void;
}): boolean {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -opts.level);
    const raycaster = new THREE.Raycaster();
    const hit = (x: number, y: number) => {
        const r = opts.dom.getBoundingClientRect();
        raycaster.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), opts.camera);
        return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    };
    const start = hit(opts.clientX, opts.clientY);
    if (!start) return false;
    let moved = false;
    const move = (ev: PointerEvent) => {
        const p = hit(ev.clientX, ev.clientY);
        if (!p) return;
        const dx = p.x - start.x;
        const dz = p.z - start.z;
        if (!moved && Math.hypot(dx, dz) < 0.005) return;
        moved = true;
        opts.onMove(dx, dz, ev);
    };
    const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        opts.onEnd?.(moved);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return true;
}
