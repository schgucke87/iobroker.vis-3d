'use strict';
/**
 * The app files the web adapter serves at /vis-3d/: ioBroker uploads the adapter's
 * www/ folder into the file storage "vis-3d" on every install/update. With "only the
 * own web server" they are removed there (so /vis-3d/ of the web adapter is empty),
 * and put back from www/ when the web adapter is to serve vis-3d again.
 *
 * Only the storage "vis-3d" is touched – never "vis-3d.0" (project, models, media).
 */
const fs = require('node:fs');
const path = require('node:path');

const APP = 'vis-3d';

/** All files below a folder of the storage (paths relative to its root). */
async function listFiles(adapter, dir = '') {
    let entries;
    try {
        entries = await adapter.readDirAsync(APP, dir);
    } catch {
        return [];
    }
    const out = [];
    for (const e of entries ?? []) {
        if (!e?.file || e.file.startsWith('_data.json')) continue;
        const p = dir ? `${dir}/${e.file}` : e.file;
        if (e.isDir) out.push(...(await listFiles(adapter, p)));
        else out.push(p);
    }
    return out;
}

async function hasApp(adapter) {
    try {
        return !!(await adapter.fileExistsAsync(APP, 'index.html'));
    } catch {
        return false;
    }
}

/** Removes the app from the web adapter's storage; returns how many files went. */
async function removeAppFiles(adapter) {
    if (!(await hasApp(adapter))) return 0;
    const files = await listFiles(adapter);
    // index.html last: while files are going, the page does not open half
    files.sort((a, b) => Number(a === 'index.html') - Number(b === 'index.html'));
    for (const f of files) {
        try {
            await adapter.delFileAsync(APP, f);
        } catch {
            /* already gone */
        }
    }
    return files.length;
}

/** Puts the app back from the adapter's www/ folder when it is missing there; returns how many files. */
async function restoreAppFiles(adapter, wwwDir) {
    if (await hasApp(adapter)) return 0;
    const files = [];
    const walk = dir => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else files.push(p);
        }
    };
    walk(wwwDir);
    // index.html last: the page only appears once everything it needs is there
    files.sort((a, b) => Number(path.basename(a) === 'index.html') - Number(path.basename(b) === 'index.html'));
    for (const f of files) await adapter.writeFileAsync(APP, path.relative(wwwDir, f).split(path.sep).join('/'), fs.readFileSync(f));
    return files.length;
}

/** "web" | "own" | "both" – older settings had only the checkbox of the own web server. */
function serveMode(config) {
    if (config.serve === 'web' || config.serve === 'own' || config.serve === 'both') return config.serve;
    return config.webEnabled ? 'both' : 'web';
}

module.exports = { removeAppFiles, restoreAppFiles, serveMode, listFiles };
