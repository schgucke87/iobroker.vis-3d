import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Renders a dialog/overlay into document.body. React bubbles events through
 * portals to the component that rendered them – a tile that opens its dialog on
 * click would get the click on the dialog's × as well and open it right again.
 * The wrapper ends clicks at the portal (pointer and key events pass on, so
 * Escape and outside-pointer handlers keep working).
 */
export function bodyPortal(node: ReactNode) {
    return createPortal(
        <div className="body-portal" onClick={e => e.stopPropagation()}>
            {node}
        </div>,
        document.body,
    );
}
