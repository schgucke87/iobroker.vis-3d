/**
 * Furniture from a description, via an AI model (OpenAI ChatGPT or Google
 * Gemini), called directly from the browser with the user's own API key.
 *
 * The model does not draw a mesh: it returns a list of simple parts
 * (box, cylinder, …, holes, groups) as structured JSON, which becomes a
 * document of the furniture editor and can be edited there like any other.
 */
import type { CadDoc, CadPrimitive, CadShape } from './types';
import { groupShapes, shapeBox } from './csg';
import { uid } from '../model/ops';
import type { AssetCategory, Mount } from '../model/types';

export type AiProvider = 'openai' | 'gemini';

export const AI_PROVIDERS: Record<AiProvider, { label: string; models: string[]; keyHint: string }> = {
    openai: { label: 'ChatGPT (OpenAI)', models: ['gpt-5', 'gpt-5-mini', 'gpt-4.1'], keyHint: 'platform.openai.com → API keys' },
    gemini: { label: 'Gemini (Google)', models: ['gemini-2.5-pro', 'gemini-2.5-flash'], keyHint: 'aistudio.google.com → API-Schlüssel' },
};

// ---------- settings in the browser only (never in the project, which others can read) ----------

export interface AiSettings {
    provider: AiProvider;
    model: Record<AiProvider, string>;
    key: Partial<Record<AiProvider, string>>;
}

const KEY = 'vis3d.ai';
export function loadAiSettings(): AiSettings {
    const def: AiSettings = { provider: 'openai', model: { openai: AI_PROVIDERS.openai.models[0], gemini: AI_PROVIDERS.gemini.models[0] }, key: {} };
    try {
        const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<AiSettings>;
        return { ...def, ...v, model: { ...def.model, ...v.model }, key: { ...v.key } };
    } catch {
        return def;
    }
}
export function saveAiSettings(s: AiSettings) {
    try {
        localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
        /* storage blocked: the settings last for this page only */
    }
}

// ---------- what the model returns ----------

const SHAPES: CadPrimitive[] = ['box', 'cylinder', 'sphere', 'cone', 'wedge', 'halfCylinder'];
const CATEGORIES: AssetCategory[] = ['furniture', 'lighting', 'appliance', 'plant', 'garden', 'decor', 'other'];
const MOUNTS: Mount[] = ['floor', 'wall', 'ceiling'];

export interface AiPart {
    name: string;
    shape: CadPrimitive;
    hole: boolean;
    color: string;
    group: string;
    x: number;
    y: number;
    z: number;
    width: number;
    height: number;
    depth: number;
    rotX: number;
    rotY: number;
    rotZ: number;
}

export interface AiDesign {
    name: string;
    category: AssetCategory;
    mount: Mount;
    note: string;
    parts: AiPart[];
}

const num = { type: 'number' };
const str = { type: 'string' };
/** JSON schema of the answer (strict: every field required, no extra fields). */
export const DESIGN_SCHEMA = {
    type: 'object',
    properties: {
        name: str,
        category: { type: 'string', enum: CATEGORIES },
        mount: { type: 'string', enum: MOUNTS },
        note: str,
        parts: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    name: str,
                    shape: { type: 'string', enum: SHAPES },
                    hole: { type: 'boolean' },
                    color: str,
                    group: str,
                    x: num,
                    y: num,
                    z: num,
                    width: num,
                    height: num,
                    depth: num,
                    rotX: num,
                    rotY: num,
                    rotZ: num,
                },
                required: ['name', 'shape', 'hole', 'color', 'group', 'x', 'y', 'z', 'width', 'height', 'depth', 'rotX', 'rotY', 'rotZ'],
                additionalProperties: false,
            },
        },
    },
    required: ['name', 'category', 'mount', 'note', 'parts'],
    additionalProperties: false,
} as const;

export const SYSTEM_PROMPT = `You design simple 3D models of furniture and household objects for a smart-home floor plan, built from primitive parts like in Tinkercad. Answer only with JSON that matches the schema.

Coordinate system and units:
- All lengths in centimetres, angles in degrees.
- Y points up; the floor is y = 0. The object stands centred on x = 0, z = 0. Its front faces +Z (towards the viewer), its back is at −Z, its right side at +X.
- x, y, z is the CENTRE of a part's bounding box; width (X), height (Y), depth (Z) is its size before rotation. A part resting on the floor has y = height / 2.
- Rotation is around the part's centre (Euler angles, order XYZ). Prefer single-axis rotations.

Shapes (all fill their bounding box):
- box: a cuboid.
- cylinder: axis along Y (upright). width = depth = diameter. For a horizontal rod rotate 90° around X or Z.
- sphere: an ellipsoid; width = height = depth for a ball.
- cone: tip at the top (+Y), base at the bottom.
- halfCylinder: a half round bar lying along Z, the flat side down and the dome up (for rounded tops and edges).
- wedge: a ramp along Z, full height at the back (−Z), zero height at the front (+Z).

Holes: a part with "hole": true is cut out of the solid parts that have the SAME non-empty "group" value (e.g. drawers, handles recesses, a sink in a counter, a hollow pot). Holes without a group have no effect. Use an empty string as group for ordinary parts.

Guidelines:
- Use realistic dimensions (a dining chair seat is about 45 cm high, a table top about 75 cm, a door handle about 1–2 cm thick).
- Use as few parts as needed for a recognisable model: usually 3–40, at most 80. Parts should touch or overlap slightly so the object is closed, nothing floats.
- Colours as #rrggbb, realistic materials (wood, metal, fabric). Give every part a short name in the user's language.
- mount: "floor" for standing objects, "wall" for objects hanging on a wall (their back at z = −depth/2 touches the wall), "ceiling" for objects hanging from the ceiling (their top is the highest point).
- category: the best fitting one of the enum.
- name: a short name for the object in the user's language; note: one short sentence about what you built or changed, in the user's language.
- When you get an existing model, return the COMPLETE updated list of parts (unchanged parts included), applying only the requested change.`;

// ---------- calling the providers ----------

export interface AiRequest {
    prompt: string;
    /** Existing model to change (its parts are sent along). */
    current?: CadDoc;
    /** Photo or sketch as a data URL. */
    image?: string;
    /** Several photos / sketches of the same object (data URLs), e.g. from the front, the side and a sketch with sizes. */
    images?: string[];
}

/** Most pictures sent with one request. */
export const MAX_AI_IMAGES = 4;

/** The request's pictures (image and images together, at most MAX_AI_IMAGES). */
export const requestImages = (req: AiRequest): string[] => [...(req.image ? [req.image] : []), ...(req.images ?? [])].slice(0, MAX_AI_IMAGES);

export class AiError extends Error {}

function userText(req: AiRequest): string {
    const n = requestImages(req).length;
    const pictures =
        n > 1 ? `\n\nThe ${n} attached pictures all show this same object (different views, details or a sketch with sizes); combine what they show into one model.` : '';
    if (!req.current?.shapes.length) return req.prompt + pictures;
    return `Here is the current model:\n${JSON.stringify({ parts: docToParts(req.current) })}\n\nChange it as follows: ${req.prompt}${pictures}`;
}

async function readError(r: Response): Promise<string> {
    const text = await r.text().catch(() => '');
    try {
        const j = JSON.parse(text) as { error?: { message?: string } };
        if (j.error?.message) return j.error.message;
    } catch {
        /* not JSON */
    }
    return text.slice(0, 300) || r.statusText;
}

function httpError(provider: AiProvider, status: number, message: string): AiError {
    const who = AI_PROVIDERS[provider].label;
    if (status === 401 || status === 403) return new AiError(`${who}: API-Schlüssel ungültig oder ohne Berechtigung (${message})`);
    if (status === 404) return new AiError(`${who}: Modell nicht gefunden – bitte den Modellnamen prüfen (${message})`);
    if (status === 429) return new AiError(`${who}: Kontingent oder Ratenlimit erreicht – später erneut versuchen (${message})`);
    return new AiError(`${who}: Fehler ${status} – ${message}`);
}

async function callOpenAI(req: AiRequest, key: string, model: string, signal?: AbortSignal): Promise<string> {
    const content: unknown[] = [{ type: 'text', text: userText(req) }];
    for (const url of requestImages(req)) content.push({ type: 'image_url', image_url: { url } });
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
            model,
            messages: [
                { role: 'system', content: SYSTEM_PROMPT },
                { role: 'user', content },
            ],
            response_format: { type: 'json_schema', json_schema: { name: 'furniture_design', strict: true, schema: DESIGN_SCHEMA } },
        }),
    });
    if (!r.ok) throw httpError('openai', r.status, await readError(r));
    const j = (await r.json()) as { choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[] };
    const msg = j.choices?.[0]?.message;
    if (msg?.refusal) throw new AiError(`ChatGPT hat die Anfrage abgelehnt: ${msg.refusal}`);
    if (j.choices?.[0]?.finish_reason === 'length') throw new AiError('Die Antwort war zu lang und wurde abgeschnitten – bitte ein einfacheres Objekt beschreiben.');
    if (!msg?.content) throw new AiError('ChatGPT hat keine Antwort geliefert.');
    return msg.content;
}

/** Gemini takes an OpenAPI-style schema: the same, without additionalProperties. */
export function geminiSchema(s: unknown): unknown {
    if (Array.isArray(s)) return s.map(geminiSchema);
    if (s && typeof s === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(s)) if (k !== 'additionalProperties') out[k] = geminiSchema(v);
        return out;
    }
    return s;
}

async function callGemini(req: AiRequest, key: string, model: string, signal?: AbortSignal): Promise<string> {
    const parts: unknown[] = [{ text: userText(req) }];
    for (const url of requestImages(req)) {
        const m = /^data:([^;]+);base64,(.*)$/.exec(url);
        if (m) parts.push({ inlineData: { mimeType: m[1], data: m[2] } });
    }
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
            contents: [{ role: 'user', parts }],
            generationConfig: { responseMimeType: 'application/json', responseSchema: geminiSchema(DESIGN_SCHEMA) },
        }),
    });
    if (!r.ok) throw httpError('gemini', r.status, await readError(r));
    const j = (await r.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
        promptFeedback?: { blockReason?: string };
    };
    if (j.promptFeedback?.blockReason) throw new AiError(`Gemini hat die Anfrage blockiert (${j.promptFeedback.blockReason}).`);
    const c = j.candidates?.[0];
    if (c?.finishReason === 'MAX_TOKENS') throw new AiError('Die Antwort war zu lang und wurde abgeschnitten – bitte ein einfacheres Objekt beschreiben.');
    const text = c?.content?.parts?.map(p => p.text ?? '').join('') ?? '';
    if (!text) throw new AiError(`Gemini hat keine Antwort geliefert${c?.finishReason ? ` (${c.finishReason})` : ''}.`);
    return text;
}

/** Asks the chosen provider for a design and turns it into a furniture-editor document. */
export async function generateDesign(req: AiRequest, settings: AiSettings, signal?: AbortSignal): Promise<{ design: AiDesign; doc: CadDoc }> {
    const provider = settings.provider;
    const key = settings.key[provider]?.trim();
    if (!key) throw new AiError(`Bitte zuerst einen API-Schlüssel für ${AI_PROVIDERS[provider].label} eintragen.`);
    const model = settings.model[provider] || AI_PROVIDERS[provider].models[0];
    let text: string;
    try {
        text = provider === 'openai' ? await callOpenAI(req, key, model, signal) : await callGemini(req, key, model, signal);
    } catch (e) {
        if (e instanceof AiError || (e as Error).name === 'AbortError') throw e;
        // fetch itself failed: offline, blocked by the network or by CORS
        throw new AiError(`${AI_PROVIDERS[provider].label} ist nicht erreichbar (${(e as Error).message}). Besteht eine Internetverbindung?`);
    }
    const design = parseDesign(text);
    return { design, doc: designToDoc(design) };
}

// ---------- converting ----------

const clampNum = (v: unknown, def: number, min = -1e4, max = 1e4) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def);
const isColor = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);

/** Parses and checks the model's JSON; tolerates code fences and fills gaps with safe values. */
export function parseDesign(text: string): AiDesign {
    let raw: unknown;
    try {
        raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
        throw new AiError('Die Antwort der KI war kein gültiges JSON.');
    }
    const o = (raw ?? {}) as Partial<Record<keyof AiDesign, unknown>>;
    const parts = (Array.isArray(o.parts) ? o.parts : []).slice(0, 120).flatMap((p): AiPart[] => {
        const q = (p ?? {}) as Partial<Record<keyof AiPart, unknown>>;
        if (!SHAPES.includes(q.shape as CadPrimitive)) return [];
        const size = (v: unknown) => clampNum(v, 10, 0.1, 2000);
        return [
            {
                name: typeof q.name === 'string' ? q.name.slice(0, 60) : '',
                shape: q.shape as CadPrimitive,
                hole: q.hole === true,
                color: isColor(q.color) ? q.color : '#c49a6c',
                group: typeof q.group === 'string' ? q.group.slice(0, 40) : '',
                x: clampNum(q.x, 0),
                y: clampNum(q.y, 0),
                z: clampNum(q.z, 0),
                width: size(q.width),
                height: size(q.height),
                depth: size(q.depth),
                rotX: clampNum(q.rotX, 0, -360, 360),
                rotY: clampNum(q.rotY, 0, -360, 360),
                rotZ: clampNum(q.rotZ, 0, -360, 360),
            },
        ];
    });
    if (!parts.some(p => !p.hole)) throw new AiError('Die KI hat kein brauchbares Modell geliefert – bitte die Beschreibung präzisieren.');
    return {
        name: typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 60) : 'KI-Objekt',
        category: CATEGORIES.includes(o.category as AssetCategory) ? (o.category as AssetCategory) : 'furniture',
        mount: MOUNTS.includes(o.mount as Mount) ? (o.mount as Mount) : 'floor',
        note: typeof o.note === 'string' ? o.note.slice(0, 300) : '',
        parts,
    };
}

const cm = (v: number) => Math.round(v * 10) / 1000; // cm → m, to the millimetre

/** Parts → editor shapes; parts sharing a group become one group (holes cut out). */
export function designToDoc(d: AiDesign): CadDoc {
    const toShape = (p: AiPart): CadShape => ({
        id: uid('s'),
        kind: p.shape,
        name: p.name || undefined,
        hole: p.hole,
        color: p.color,
        position: [cm(p.x), cm(p.y), cm(p.z)],
        rotation: [p.rotX, p.rotY, p.rotZ],
        size: [cm(p.width), cm(p.height), cm(p.depth)],
    });
    const shapes: CadShape[] = [];
    const groups = new Map<string, CadShape[]>();
    for (const p of d.parts) {
        if (!p.group) {
            // a hole without group would cut nothing: leave it out
            if (!p.hole) shapes.push(toShape(p));
            continue;
        }
        groups.set(p.group, [...(groups.get(p.group) ?? []), toShape(p)]);
    }
    for (const [name, members] of groups) {
        if (!members.some(m => !m.hole)) continue;
        if (members.length === 1) {
            shapes.push(members[0]);
            continue;
        }
        shapes.push({ ...groupShapes(members), name });
    }
    // stand on the floor: lift or lower everything so the lowest point is y = 0
    const minY = Math.min(...shapes.map(s => shapeBox(s).min.y));
    if (Number.isFinite(minY) && Math.abs(minY) > 1e-4) for (const s of shapes) s.position = [s.position[0], s.position[1] - minY, s.position[2]];
    return { version: 1, shapes };
}

/** The editor document as parts for the model (to change an existing design). */
export function docToParts(doc: CadDoc): AiPart[] {
    const out: AiPart[] = [];
    const r = (m: number) => Math.round(m * 1000) / 10; // m → cm
    const walk = (s: CadShape, group: string, offset: [number, number, number]) => {
        const pos: [number, number, number] = [s.position[0] + offset[0], s.position[1] + offset[1], s.position[2] + offset[2]];
        if (s.kind === 'group') {
            // scaled or rotated groups are passed on with their parts at the base size (good enough to describe them)
            for (const c of s.children ?? []) walk(c, s.name || group || uid('g'), pos);
            return;
        }
        out.push({
            name: s.name ?? '',
            shape: s.kind,
            hole: s.hole,
            color: s.color,
            group,
            x: r(pos[0]),
            y: r(pos[1]),
            z: r(pos[2]),
            width: r(s.size[0]),
            height: r(s.size[1]),
            depth: r(s.size[2]),
            rotX: s.rotation[0],
            rotY: s.rotation[1],
            rotZ: s.rotation[2],
        });
    };
    for (const s of doc.shapes) walk(s, '', [0, 0, 0]);
    return out;
}
