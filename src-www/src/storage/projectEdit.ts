/**
 * Changing the project from the view (menus designed there, problems hidden
 * for good): in the editor the open project changes and saves by itself; in
 * the view the change goes into the newest stored project, so changes made
 * meanwhile in the editor on another screen stay.
 */
import { useEditor } from '../model/store';
import type { Project } from '../model/types';
import { loadProject, saveProject } from './local';

const inEditor = () => new URLSearchParams(location.search).has('edit');

export async function saveProjectChange(apply: (p: Project) => Project): Promise<void> {
    if (inEditor()) {
        useEditor.setState(s => ({ project: apply(s.project) }));
        return;
    }
    const latest = (await loadProject().catch(() => null)) ?? useEditor.getState().project;
    const next = apply(latest);
    await saveProject(next);
    useEditor.setState({ project: next });
}
