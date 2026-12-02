/**
 * gzip in the browser (CompressionStream). 3D models (GLB) shrink to about a
 * fifth – they travel to phones over the ioBroker connection uncompressed.
 */
export const canCompress = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

/** gzip data starts with 1f 8b. */
export function isGzip(data: ArrayBuffer): boolean {
    const b = new Uint8Array(data, 0, Math.min(2, data.byteLength));
    return b.length === 2 && b[0] === 0x1f && b[1] === 0x8b;
}

async function pipe(data: ArrayBuffer, stream: CompressionStream | DecompressionStream): Promise<ArrayBuffer> {
    const out = new Blob([data]).stream().pipeThrough(stream as unknown as TransformStream<Uint8Array, Uint8Array>);
    return new Response(out).arrayBuffer();
}

export const gzip = (data: ArrayBuffer): Promise<ArrayBuffer> => pipe(data, new CompressionStream('gzip'));
export const gunzip = (data: ArrayBuffer): Promise<ArrayBuffer> => pipe(data, new DecompressionStream('gzip'));
