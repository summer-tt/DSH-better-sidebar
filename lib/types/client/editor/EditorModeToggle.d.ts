import type { ReactNode } from 'react';
import type { EditorToolbarState } from '../service.ts';
/** The second tab shows paged source when the editor cannot load a document. */
export declare function EditorModeToggle({ mode, readOnly, onChange }: {
    mode: EditorToolbarState['mode'];
    readOnly: boolean;
    onChange: (mode: EditorToolbarState['mode']) => void;
}): ReactNode;
