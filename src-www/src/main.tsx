import { StrictMode } from 'react';
import { setRecompressAssets } from './assets/assetStore';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CrashBoundary, GraphicsLost } from './ui/CrashScreen';
import { useEditor } from './model/store';
import { loadLocal, loadProject, saveProject, setPendingSave, useFileStore } from './storage/local';
import { demoProject } from './model/demo';
import * as THREE from 'three';
import { ConnectError, initBackend, projectStateIds, syncSubscriptions, useConnection } from './iobroker/connect';
import { usePlan } from './ui/planStore';
import { useHealth } from './ui/Health';
import { BootScreen, ConnectFailed, ConnectionLost, ModelLoading } from './ui/BootScreen';
import { useSaveStatus } from './storage/saveStatus';
import './styles.css';
import { initTheme } from './ui/theme';
import { initPwa } from './pwa';

initTheme();
initPwa();

const params = new URLSearchParams(location.search);
const edit = params.has('edit');
// the editor rewrites old, uncompressed models compressed when it reads them
setRecompressAssets(edit);

// ?debug exposes the stores for troubleshooting in the browser console (and for UI tests)
if (params.has('debug')) {
    Object.assign(window, { __vis3d: { ...(window as { __vis3d?: object }).__vis3d, THREE, useEditor, useConnection, usePlan, useHealth } });
}

async function start() {
    const root = createRoot(document.getElementById('root')!);
    const isDemo = params.has('demo');
    root.render(<BootScreen step={isDemo ? 'Starte Demo …' : 'Verbinde mit ioBroker …'} />);

    let backend;
    try {
        backend = await initBackend();
    } catch (e) {
        if (!(e instanceof ConnectError)) throw e;
        root.render(<ConnectFailed error={e} />);
        return;
    }
    useFileStore(backend.files);

    root.render(<BootScreen step="Lade Projekt …" />);
    let project = null;
    try {
        project = await loadProject();
    } catch (e) {
        console.error('Projekt konnte nicht geladen werden', e);
    }
    // first start: the demo house, wired to the simulated datapoints when there is no ioBroker
    useEditor.getState().setProject(project ?? demoProject({ bindings: backend.kind === 'demo' }));
    useEditor.temporal.getState().clear();

    // live datapoints follow the project
    syncSubscriptions(projectStateIds(useEditor.getState().project));
    useEditor.subscribe((s, prev) => {
        if (s.project !== prev.project) syncSubscriptions(projectStateIds(s.project));
    });

    if (edit) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let running: Promise<void> = Promise.resolve();
        const write = async () => {
            timer = undefined;
            setPendingSave(null);
            try {
                await saveProject(useEditor.getState().project);
                useSaveStatus.setState({ status: 'saved', error: undefined });
            } catch (e) {
                useSaveStatus.setState({ status: 'error', error: String((e as Error)?.message ?? e) });
                throw e;
            }
        };
        useEditor.subscribe((s, prev) => {
            if (s.project === prev.project) return;
            clearTimeout(timer);
            useSaveStatus.setState({ status: 'saving' });
            timer = setTimeout(() => void (running = write().catch(() => undefined)), backend.files ? 1000 : 400);
            // leaving the editor (same window): written at once
            setPendingSave(async () => {
                if (timer) {
                    clearTimeout(timer);
                    running = write();
                }
                await running;
            });
        });
    } else if (!backend.files) {
        // standalone: keep viewer tabs in sync with the editor tab
        window.addEventListener('storage', e => {
            if (e.key === 'vis3d.project') {
                const p = loadLocal();
                if (p) useEditor.setState({ project: p });
            }
        });
    }

    root.render(
        <StrictMode>
            <CrashBoundary>
                <App edit={edit} />
                <GraphicsLost />
                <ConnectionLost />
                <ModelLoading />
            </CrashBoundary>
        </StrictMode>,
    );
}

void start();
