// Pure hierarchy view state: the three flags (collapsed, hidden, locked) held
// by key, so they survive undo, Play, save and reopen. Eraseable TypeScript:
// `import type` only, no enum, decorator, parameter property or value import.
//
// The engine's GameObjects are replaced wholesale by every undo, Stop and
// script rebuild, so the flags cannot live on the objects. They live here,
// keyed by name path, and are captured before every `clear()` and resolved
// after every load (the `SceneService` hooks).

export type ViewFlag = 'collapsed' | 'hidden' | 'locked';

export const VIEW_FLAGS: readonly ViewFlag[] = ['collapsed', 'hidden', 'locked'];

/** One scene's remembered flags, by key. */
export type SceneFlags = Record<ViewFlag, string[]>;

/** The on-disk file: `.editor/hierarchy.json`. */
export interface HierarchyFile {
    version: 1;
    scenes: Record<string, SceneFlags>;
}

/**
 * A read of the file. `foreign` is a version this editor does not read — it is
 * never overwritten.
 */
export type ReadResult = { kind: 'ok'; file: HierarchyFile } | { kind: 'foreign' };

// ── Keys ─────────────────────────────────────────────────────────────

const ESCAPES: ReadonlyMap<string, string> = new Map([
    ['%', '%25'],
    ['/', '%2F'],
    ['#', '%23'],
]);

// A name's path segment: `%`, `/` and `#` written as `%25`, `%2F`, `%23`, so a
// name `A/B` beside the chain A > B does not collide with it.
function segmentOf(name: string): string {
    let out = '';
    for (const ch of name) {
        const esc = ESCAPES.get(ch);
        out += esc !== undefined ? esc : ch;
    }
    return out;
}

/**
 * Every node's key: a root's key is its segment; a child's is its parent's key
 * plus `/` plus its segment. Siblings of the same name are numbered from the
 * first: the 1st keeps the bare segment, the 2nd and later carry `#n` (n ≥ 1).
 * Deterministic on a call and on a second call; a chain 2000 deep is walked on
 * an explicit stack.
 */
export function keysOf<T>(
    roots: readonly T[],
    name: (n: T) => string,
    children: (n: T) => readonly T[],
): Map<T, string> {
    const keys = new Map<T, string>();
    const stack: { node: T; prefix: string }[] = [];
    // Number roots of the same name like siblings: the first is bare, the n-th
    // later is `#n`. A root's key is its segment; its children's prefix is the
    // key plus `/`.
    const rootOcc = new Map<string, number>();
    for (const root of roots) {
        const seg = segmentOf(name(root));
        const n = rootOcc.get(seg) ?? 0;
        rootOcc.set(seg, n + 1);
        keys.set(root, n === 0 ? seg : `${seg}#${n}`);
    }
    for (let i = roots.length - 1; i >= 0; i--) {
        stack.push({ node: roots[i], prefix: keys.get(roots[i])! + '/' });
    }
    while (stack.length > 0) {
        const entry = stack.pop()!;
        const kids = children(entry.node);
        // Number the children in sibling order: the first of a name is bare,
        // the n-th later carries `#n`. A child's key is the parent's prefix
        // plus its segment; its own children's prefix is the key plus `/`.
        const occ = new Map<string, number>();
        for (const kid of kids) {
            const seg = segmentOf(name(kid));
            const n = occ.get(seg) ?? 0;
            occ.set(seg, n + 1);
            keys.set(kid, `${entry.prefix + seg}${n === 0 ? '' : '#' + n}`);
        }
        for (let i = kids.length - 1; i >= 0; i--) {
            stack.push({ node: kids[i], prefix: keys.get(kids[i])! + '/' });
        }
    }
    return keys;
}

// ── The memory ──────────────────────────────────────────────────────

/**
 * The flags remembered between scene rebuilds, by key. `capture` sets the
 * flags of every live key, or deletes an entry when the live set is empty —
 * so a reused name does not erase a remembered flag for another key. Keys not
 * in `live` stay.
 */
export class ViewMemory {
    private _flags = new Map<string, Set<ViewFlag>>();

    /**
     * For every key in `live`, set its flags, or delete the entry when the set
     * is empty. Keys not in `live` are kept.
     */
    capture(live: ReadonlyMap<string, ReadonlySet<ViewFlag>>): void {
        for (const [key, set] of live) {
            if (set.size === 0) this._flags.delete(key);
            else this._flags.set(key, new Set(set));
        }
    }

    /** The flags remembered for a key, empty when none. */
    flagsOf(key: string): ReadonlySet<ViewFlag> {
        return this._flags.get(key) ?? new Set<ViewFlag>();
    }

    /** Replaces every remembered flag with the scene's. */
    load(flags: SceneFlags): void {
        this._flags = new Map();
        for (const flag of VIEW_FLAGS) {
            const list = flags[flag];
            for (const key of list) {
                let set = this._flags.get(key);
                if (set === undefined) {
                    set = new Set<ViewFlag>();
                    this._flags.set(key, set);
                }
                set.add(flag);
            }
        }
    }

    /** Forgets every flag. */
    clear(): void {
        this._flags = new Map();
    }
}

// ── The file format ─────────────────────────────────────────────────

const LIST_LIMIT = 10000;

function emptyFlags(): SceneFlags {
    return { collapsed: [], hidden: [], locked: [] };
}

// A stored list: only strings, de-duplicated, the first 10000.
function cleanList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of value) {
        if (typeof item !== 'string') continue;
        if (seen.has(item)) continue;
        seen.add(item);
        out.push(item);
        if (out.length >= LIST_LIMIT) break;
    }
    return out;
}

/**
 * Parses the file text. `null`, empty, not JSON, or not a plain object reads as
 * an empty file of this version; a `version` that is not 1 reads as `foreign`,
 * which is never overwritten.
 */
export function readHierarchyFile(text: string | null): ReadResult {
    if (text === null || text.trim() === '') return { kind: 'ok', file: { version: 1, scenes: {} } };
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        return { kind: 'ok', file: { version: 1, scenes: {} } };
    }
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        return { kind: 'ok', file: { version: 1, scenes: {} } };
    }
    const obj = data as Record<string, unknown>;
    if (obj.version !== 1) return { kind: 'foreign' };
    const rawScenes = obj.scenes;
    const scenes = Object.create(null) as Record<string, SceneFlags>;
    if (typeof rawScenes === 'object' && rawScenes !== null && !Array.isArray(rawScenes)) {
        for (const [path, rawFlags] of Object.entries(rawScenes)) {
            const flags = emptyFlags();
            if (typeof rawFlags === 'object' && rawFlags !== null && !Array.isArray(rawFlags)) {
                const f = rawFlags as Record<string, unknown>;
                flags.collapsed = cleanList(f.collapsed);
                flags.hidden = cleanList(f.hidden);
                flags.locked = cleanList(f.locked);
            }
            scenes[path] = flags;
        }
    }
    return { kind: 'ok', file: { version: 1, scenes } };
}

// A scene's lists sorted; an all-empty scene is left out of the file.
function flagsOfScene(flags: SceneFlags): SceneFlags {
    const out = emptyFlags();
    for (const flag of VIEW_FLAGS) {
        out[flag] = [...flags[flag]].sort();
    }
    return out;
}

function hasAny(flags: SceneFlags): boolean {
    for (const flag of VIEW_FLAGS) {
        if (flags[flag].length > 0) return true;
    }
    return false;
}

/**
 * Serializes the file: two-space JSON, a final newline, scenes and lists
 * sorted, a scene with three empty lists left out.
 */
export function writeHierarchyFile(file: HierarchyFile): string {
    const scenes = Object.create(null) as Record<string, SceneFlags>;
    const paths = Object.keys(file.scenes).sort();
    for (const path of paths) {
        const flags = flagsOfScene(file.scenes[path]);
        if (hasAny(flags)) scenes[path] = flags;
    }
    const body = { version: 1, scenes };
    return JSON.stringify(body, null, 2) + '\n';
}
