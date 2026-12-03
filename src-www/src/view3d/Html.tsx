/**
 * drei's <Html>, mounted only once the canvas is connected to its event source.
 *
 * drei appends the overlay to `events.connected`, falling back to the canvas' parent before that is set.
 * r3f connects after the first render, so an overlay mounted at once switched its container right after:
 * the first one stayed empty (two roots on one element), and when the view closed, r3f disconnects and the
 * overlays switched back, failing to remove a node from the wrong parent. Waiting for the connection
 * (and leaving before the disconnection) keeps one container for an overlay's whole life.
 */
import { forwardRef, type ComponentProps } from 'react';
import { Html as DreiHtml } from '@react-three/drei';
import { useThree } from '@react-three/fiber';

export const Html = forwardRef<HTMLDivElement, ComponentProps<typeof DreiHtml>>(function Html(props, ref) {
    const connected = useThree(s => s.events.connected);
    return connected ? <DreiHtml ref={ref} {...props} /> : null;
});
