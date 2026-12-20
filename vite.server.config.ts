import { defineConfig } from 'vite';

// The system status logic for the adapter process (main.cjs): built from the same
// sources as the browser, into lib/status-core.cjs (CommonJS for Node.js).
export default defineConfig({
    publicDir: false,
    build: {
        ssr: 'src-www/src/server/statusCore.ts',
        outDir: 'lib',
        emptyOutDir: false,
        target: 'node18',
        minify: false,
        sourcemap: false,
        rollupOptions: { output: { format: 'cjs', entryFileNames: 'status-core.cjs' } },
    },
});
