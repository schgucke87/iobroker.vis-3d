import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { useEditor } from '../model/store';
import { useConnection } from '../iobroker/connect';

/** How long the view keeps drawing after an input or a change (ms): camera damping and short transitions. */
const AWAKE_MS = 2500;

/**
 * With frameloop "demand" the view only draws when something happens – a
 * wall tablet showing a quiet house no longer draws 60 frames a second.
 * Animations ask for their next frame themselves (invalidate in useFrame),
 * the camera controls do too; this keeps the view awake for a moment after
 * user input and draws a frame when the project, the view state or a
 * datapoint changes.
 */
export function FrameDriver() {
    const invalidate = useThree(s => s.invalidate);
    const dom = useThree(s => s.gl.domElement);
    useEffect(() => {
        let until = performance.now() + AWAKE_MS;
        let raf = 0;
        const tick = () => {
            if (performance.now() < until) invalidate();
            raf = requestAnimationFrame(tick);
        };
        const wake = () => {
            until = Math.max(until, performance.now() + AWAKE_MS);
            invalidate();
        };
        raf = requestAnimationFrame(tick);
        const events = ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'touchstart', 'touchmove'] as const;
        events.forEach(e => window.addEventListener(e, wake, { passive: true }));
        window.addEventListener('resize', wake);
        document.addEventListener('visibilitychange', wake);
        // a changed value or view state needs one new frame; whatever animates from it asks for more itself
        const once = () => invalidate();
        const unsubs = [useEditor.subscribe(once), useConnection.subscribe(once)];
        return () => {
            cancelAnimationFrame(raf);
            events.forEach(e => window.removeEventListener(e, wake));
            window.removeEventListener('resize', wake);
            document.removeEventListener('visibilitychange', wake);
            unsubs.forEach(u => u());
        };
    }, [invalidate, dom]);
    return null;
}
