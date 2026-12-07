import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiError, designToDoc, docToParts, generateDesign, geminiSchema, parseDesign, type AiPart, type AiSettings } from './ai';
import { shapeBox } from './csg';

const part = (p: Partial<AiPart>): AiPart => ({ name: '', shape: 'box', hole: false, color: '#aa8855', group: '', x: 0, y: 0, z: 0, width: 10, height: 10, depth: 10, rotX: 0, rotY: 0, rotZ: 0, ...p });

const table = {
    name: 'Tisch',
    category: 'furniture',
    mount: 'floor',
    note: 'Ein Tisch.',
    parts: [
        part({ name: 'Platte', x: 0, y: 73, z: 0, width: 120, height: 4, depth: 80 }),
        ...[-1, 1].flatMap(sx => [-1, 1].map(sz => part({ name: 'Bein', x: sx * 55, y: 35.5, z: sz * 35, width: 5, height: 71, depth: 5 }))),
    ],
};

describe('AI designs', () => {
    it('turns parts in cm into editor shapes in m standing on the floor', () => {
        const doc = designToDoc(parseDesign(JSON.stringify(table)));
        expect(doc.shapes).toHaveLength(5);
        expect(doc.shapes[0].size).toEqual([1.2, 0.04, 0.8]);
        expect(Math.min(...doc.shapes.map(s => shapeBox(s).min.y))).toBeCloseTo(0, 5);
    });

    it('groups parts with the same group and cuts their holes', () => {
        const d = parseDesign(
            JSON.stringify({
                ...table,
                parts: [
                    part({ name: 'Korpus', group: 'k', y: 20, width: 40, height: 40, depth: 40 }),
                    part({ name: 'Fach', group: 'k', hole: true, y: 20, z: 5, width: 30, height: 30, depth: 32 }),
                    part({ name: 'Loch ohne Gruppe', hole: true }),
                ],
            }),
        );
        const doc = designToDoc(d);
        expect(doc.shapes).toHaveLength(1);
        expect(doc.shapes[0].kind).toBe('group');
        expect(doc.shapes[0].children).toHaveLength(2);
    });

    it('cleans up bad answers', () => {
        expect(() => parseDesign('kein json')).toThrow(AiError);
        expect(() => parseDesign(JSON.stringify({ parts: [part({ hole: true, group: 'a' })] }))).toThrow(AiError);
        const d = parseDesign('```json\n' + JSON.stringify({ name: 1, category: 'x', mount: 'y', parts: [{ shape: 'box', color: 'rot', width: -5 }, { shape: 'torus' }] }) + '\n```');
        expect(d.parts).toHaveLength(1);
        expect(d.parts[0].color).toMatch(/^#/);
        expect(d.parts[0].width).toBeGreaterThan(0);
        expect(d.category).toBe('furniture');
        expect(d.mount).toBe('floor');
    });

    it('sends an existing model back as parts (round trip)', () => {
        const doc = designToDoc(parseDesign(JSON.stringify(table)));
        const parts = docToParts(doc);
        expect(parts).toHaveLength(5);
        expect(parts[0].width).toBeCloseTo(120);
    });

    it('removes additionalProperties for Gemini', () => {
        const s = JSON.stringify(geminiSchema({ type: 'object', additionalProperties: false, properties: { a: { type: 'object', additionalProperties: false } } }));
        expect(s).not.toContain('additionalProperties');
    });
});

describe('AI providers', () => {
    afterEach(() => vi.unstubAllGlobals());
    const settings = (provider: 'openai' | 'gemini'): AiSettings => ({ provider, model: { openai: 'gpt-5', gemini: 'gemini-2.5-flash' }, key: { [provider]: 'test-key' } });

    it('asks OpenAI for schema-bound JSON', async () => {
        const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(table) }, finish_reason: 'stop' }] })));
        vi.stubGlobal('fetch', fetchMock);
        const { design } = await generateDesign({ prompt: 'Tisch', image: 'data:image/jpeg;base64,AAAA' }, settings('openai'));
        expect(design.name).toBe('Tisch');
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('https://api.openai.com/v1/chat/completions');
        expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
        const body = JSON.parse(init.body as string);
        expect(body.model).toBe('gpt-5');
        expect(body.response_format.type).toBe('json_schema');
        expect(body.response_format.json_schema.strict).toBe(true);
        expect(body.messages[1].content[1].image_url.url).toContain('data:image/jpeg');
    });

    it('asks Gemini for schema-bound JSON', async () => {
        const fetchMock = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(table) }] }, finishReason: 'STOP' }] })));
        vi.stubGlobal('fetch', fetchMock);
        const { doc } = await generateDesign({ prompt: 'Tisch', image: 'data:image/png;base64,BBBB' }, settings('gemini'));
        expect(doc.shapes).toHaveLength(5);
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
        expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
        const body = JSON.parse(init.body as string);
        expect(body.generationConfig.responseMimeType).toBe('application/json');
        expect(body.contents[0].parts[1].inlineData).toEqual({ mimeType: 'image/png', data: 'BBBB' });
    });

    it('sends several pictures of the same object (at most four)', async () => {
        const ok = () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(table) }, finish_reason: 'stop' }] }));
        const fetchMock = vi.fn(async () => ok());
        vi.stubGlobal('fetch', fetchMock);
        const images = ['A', 'B', 'C', 'D', 'E'].map(x => `data:image/jpeg;base64,${x}`);
        await generateDesign({ prompt: 'Sessel', images }, settings('openai'));
        const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
        const content = body.messages[1].content as { type: string; text?: string; image_url?: { url: string } }[];
        expect(content.filter(c => c.type === 'image_url').map(c => c.image_url!.url)).toEqual(images.slice(0, 4));
        expect(content[0].text).toContain('4 attached pictures all show this same object');

        const gem = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(table) }] }, finishReason: 'STOP' }] })));
        vi.stubGlobal('fetch', gem);
        await generateDesign({ prompt: 'Sessel', images: images.slice(0, 2) }, settings('gemini'));
        const g = JSON.parse((gem.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
        expect(g.contents[0].parts.slice(1).map((p: { inlineData: { data: string } }) => p.inlineData.data)).toEqual(['A', 'B']);
    });

    it('explains errors in German', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Incorrect API key' } }), { status: 401 })));
        await expect(generateDesign({ prompt: 'x' }, settings('openai'))).rejects.toThrow(/API-Schlüssel ungültig/);
        await expect(generateDesign({ prompt: 'x' }, { ...settings('gemini'), key: {} })).rejects.toThrow(/API-Schlüssel für Gemini/);
    });
});
