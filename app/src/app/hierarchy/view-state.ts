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
 * flags of every live key. A key whose live set is empty is deleted only when
 * the caller marks it in `forget` — the store marks a key that was still in a
 * live set before this capture (its node was flagged earlier), so a removed
 * node's entry is dropped but a reused name cannot erase a remembered flag for
 * another object. Keys not in `live` stay.
 */
export class ViewMemory {
    private _flags = new Map<string, Set<ViewFlag>>();

    /**
     * For every key in `live`, set its flags. A key marked in `forget` whose
     * live set is empty (or that is not in `live` at all) is deleted — its node
     * was flagged earlier and now carries nothing. A key in `forget` that is
     * still flagged stays. A key not in `live` and not in `forget` is kept, so
     * a reused name cannot erase a remembered flag for another object (binding
     * note #1).
     */
    capture(
        live: ReadonlyMap<string, ReadonlySet<ViewFlag>>,
        forget: ReadonlySet<string> = new Set(),
    ): void {
        for (const [key, set] of live) {
            if (set.size > 0) this._flags.set(key, new Set(set));
        }
        for (const key of forget) {
            const set = live.get(key);
            if (set === undefined || set.size === 0) this._flags.delete(key);
        }
    }

    /** The flags remembered for a key, empty when none. A copy: callers may
     * add to it freely; the memory's own set is never handed out. */
    flagsOf(key: string): ReadonlySet<ViewFlag> {
        const set = this._flags.get(key);
        return set === undefined ? new Set<ViewFlag>() : new Set(set);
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

    /** Whether any flag is remembered. */
    isEmpty(): boolean {
        return this._flags.size === 0;
    }

    /** Every remembered key, in insertion order. */
    keys(): IterableIterator<string> {
        return this._flags.keys();
    }

    /**
     * Sets the remembered flags for a key; an empty set forgets the key. The
     * memory is keyed by name-path, so a rename records the flags under the new
     * key and keeps the old one: undoing the rename must still find them.
     */
    remember(key: string, flags: ReadonlySet<ViewFlag>): void {
        if (flags.size === 0) {
            this._flags.delete(key);
        } else {
            this._flags.set(key, new Set(flags));
        }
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

// ── The store ───────────────────────────────────────────────────────

/**
 * The ports a `ViewStore` runs on. Everything the store needs of the engine,
 * the disk and the editor is reached through these, so the store itself stays
 * pure and testable with fakes.
 */
export interface ViewPorts<T> {
    roots(): readonly T[];
    name(n: T): string;
    children(n: T): readonly T[];
    parent(n: T): T | null;
    playing(): boolean;
    /** Id of the open project; null: none open, or a switch is running. */
    project(): string | null;
    /** null: not found; rejects on any other error. */
    read(): Promise<string | null>;
    write(text: string): Promise<void>;
    changed(): void;
    warn(message: string): void;
}

// The outcome of an open's read, as a later write job sees it.
interface LoadOutcome {
    rejected: boolean;
    foreign: boolean;
    flags: SceneFlags | null;
}

// One open's read: the token it started under and the promise a write job awaits.
interface LoadRecord {
    token: number;
    settled: boolean;
    outcome: LoadOutcome;
    promise: Promise<LoadOutcome>;
}

// A serial write. `load` is the open's read the job was created under; when that
// read was still in flight at creation, the job must fold in the flags it brings.
interface WriteJob {
    projectId: string | null;
    path: string;
    flags: SceneFlags;
    load: LoadRecord | null;
    loadWasPending: boolean;
}

/**
 * The hierarchy view state: the three flags per node, held live on the nodes
 * and remembered by key across every scene rebuild. All the rules of capture,
 * restore and writing live here, driven through {@link ViewPorts}.
 */
export class ViewStore<T> {
    private readonly _ports: ViewPorts<T>;
    // One live set of nodes per flag.
    private readonly _collapsed = new Set<T>();
    private readonly _hidden = new Set<T>();
    private readonly _locked = new Set<T>();
    private readonly _memory = new ViewMemory();
    // The previous live tree, as node → { key, parentKey }: what a follow of a
    // rename (the object the memory remembers by key) matches on.
    private _prevKeys: Map<T, { key: string; parentKey: string }> | null = null;
    // The current live tree, in the same shape.
    private _curKeys: Map<T, { key: string; parentKey: string }> = new Map();
    // Every key a live node carried in this scene. A remembered key that was
    // never live here came from the file at open: another content version may
    // hold that object, so a save keeps the entry.
    private readonly _everLive = new Set<string>();
    // A key that has been in a live set at some point (its node was flagged).
    // Such a key may be forgotten when it carries nothing now; a key that was
    // never flagged (a reused name) must not erase a remembered flag.
    private readonly _flaggedEver = new Set<string>();
    // Nodes that sat in a live set at some point. Tells a node whose flag was
    // turned off (forget its key) from a new node reusing the same name (keep
    // the remembered flag of the object it replaced).
    private readonly _wasFlagged = new WeakSet<object>();
    private _path: string | null = null;
    private _captureOff = false;
    private _openToken = 0;
    private _load: LoadRecord | null = null;
    private readonly _foreignWarned = new Set<string>();
    private _chain: Promise<void> = Promise.resolve();

    constructor(ports: ViewPorts<T>) {
        this._ports = ports;
    }

    // ── Reads ────────────────────────────────────────────────────────

    /** Whether `n` itself carries the flag. */
    public has(n: T, flag: ViewFlag): boolean {
        return this._setOf(flag).has(n);
    }

    /** Whether `n` or one of its ancestors carries the flag (D6: inherited). */
    public hasInherited(n: T, flag: ViewFlag): boolean {
        let node: T | null = n;
        while (node !== null) {
            if (this._setOf(flag).has(node)) return true;
            node = this._ports.parent(node);
        }
        return false;
    }

    // ── Changes ──────────────────────────────────────────────────────

    /**
     * Sets `flag` on every node in `nodes`. While playing or with capture off,
     * only the live sets change. Otherwise the tree is captured and, when there
     * is a path, a write of the new flags is queued.
     */
    public set(nodes: readonly T[], flag: ViewFlag, on: boolean): void {
        const set = this._setOf(flag);
        let changed = false;
        for (const node of nodes) {
            const has = set.has(node);
            if (on && !has) {
                set.add(node);
                changed = true;
            } else if (!on && has) { set.delete(node); changed = true; }
        }
        if (!changed) return;
        this._ports.changed();
        if (this._ports.playing() || this._captureOff) return;
        // A rename since the last refresh is followed by the capture, so the
        // flag lands on the new key, not the orphaned old one.
        this._capture();
        if (this._path !== null) {
            this._queueWrite(this._path, this._flags());
        }
    }

    // ── Scene lifecycle ─────────────────────────────────────────────

    /**
     * Captures the live tree before a snapshot or clear. When `clearing`, turns
     * capture off so a second `clear()`, a partial tree left by a load that
     * threw, and the played tree at Stop are never captured.
     */
    public beforeSnapshot(clearing: boolean): void {
        this._capture();
        if (clearing) this._captureOff = true;
    }

    /** Refills the live sets from the memory by key, turns capture back on. */
    public afterLoad(): void {
        this._refreshLive();
        this._followRenames();
        this._refillFromMemory();
        this._captureOff = false;
        this._ports.changed();
    }

    /** The live tree's flags for the open scene, as a `SceneFlags`. */
    public flags(): SceneFlags {
        return this._flags();
    }

    /**
     * Points the store at `path` and, with a path, reads that scene's flags.
     * The synchronous part clears the live state and opens a fresh read; a
     * stale or rejected read is dropped or warned, never thrown.
     */
    public async sceneOpened(path: string | null): Promise<void> {
        this._clearLive();
        this._path = path;
        this._captureOff = false;
        this._openToken++;
        this._ports.changed();
        if (path === null) {
            this._load = null;
            return;
        }
        const token = this._openToken;
        const record: LoadRecord = {
            token,
            settled: false,
            outcome: { rejected: false, foreign: false, flags: null },
            promise: new Promise(async (resolve) => {
                let outcome: LoadOutcome;
                try {
                    const text = await this._ports.read();
                    const result = readHierarchyFile(text);
                    if (result.kind === 'foreign') {
                        outcome = { rejected: false, foreign: true, flags: null };
                    } else {
                        // Only this scene's flags; the others are untouched here.
                        const scene = result.file.scenes[path] ?? emptyFlags();
                        outcome = { rejected: false, foreign: false, flags: scene };
                    }
                } catch {
                    outcome = { rejected: true, foreign: false, flags: null };
                }
                record.settled = true;
                record.outcome = outcome;
                resolve(outcome);
            }),
        };
        this._load = record;
        const outcome = await record.promise;
        // A later open has superseded this one: drop the result.
        if (this._openToken !== token) return;
        if (outcome.rejected) {
            this._ports.warn('Could not read the hierarchy state');
            return;
        }
        if (outcome.flags !== null) {
            this._memory.load(outcome.flags);
            if (!this._ports.playing()) {
                this._addMemoryToSets();
            }
            this._ports.changed();
        }
    }

    /**
     * Renames the open scene's path to `path` and writes `flags` for it.
     * Resolves when that write has ended, not before.
     */
    public async savedAs(path: string, flags: SceneFlags): Promise<void> {
        this._path = path;
        await this._queueWrite(path, flags);
    }

    /** Awaits the write chain so a close or switch settles everything. */
    public async flush(): Promise<void> {
        await this._chain;
    }

    // ── internal ─────────────────────────────────────────────────────

    private _setOf(flag: ViewFlag): Set<T> {
        return flag === 'collapsed' ? this._collapsed : flag === 'hidden' ? this._hidden : this._locked;
    }

    private _clearLive(): void {
        this._collapsed.clear();
        this._hidden.clear();
        this._locked.clear();
        this._memory.clear();
        this._prevKeys = null;
        this._curKeys = new Map();
        this._everLive.clear();
        this._flaggedEver.clear();
    }

    // The live tree's flags for the open scene, over live nodes only, lists
    // sorted. A remembered key that no live node carries and that was never
    // live here is kept too: it came from the scene file at open, so a save
    // must not drop state this content version cannot see (DW-4.4b).
    private _flags(): SceneFlags {
        this._refreshLive();
        // A rename since the last refresh is followed, so the key the tree
        // carries now — not the orphaned old one — is what the file records.
        this._followRenames();
        const out = emptyFlags();
        const live = this._liveFlags();
        for (const [key, set] of live) {
            for (const flag of set) out[flag].push(key);
        }
        // A key whose object was live in this scene and is now destroyed or
        // renamed away is left out: the live keys (or their absence) are the
        // truth. Only keys never live here survive as remembered state.
        const liveKeys = new Set<string>();
        for (const record of this._curKeys.values()) liveKeys.add(record.key);
        for (const key of this._memory.keys()) {
            if (liveKeys.has(key) || this._everLive.has(key)) continue;
            for (const flag of this._memory.flagsOf(key)) out[flag].push(key);
        }
        for (const flag of VIEW_FLAGS) out[flag].sort();
        return out;
    }

    // Map every live key to the flags its live node carries.
    private _liveFlags(): Map<string, Set<ViewFlag>> {
        const out = new Map<string, Set<ViewFlag>>();
        for (const [node, record] of this._curKeys) {
            const set = new Set<ViewFlag>();
            if (this._collapsed.has(node)) set.add('collapsed');
            if (this._hidden.has(node)) set.add('hidden');
            if (this._locked.has(node)) set.add('locked');
            if (set.size > 0) out.set(record.key, set);
        }
        return out;
    }

    // Recompute the current live tree (node → { key, parentKey }), keeping the
    // previous one so a follow can match a renamed object on it.
    private _refreshLive(): void {
        const computed = this._computeKeys();
        this._prevKeys = this._curKeys.size > 0 ? this._curKeys : this._prevKeys;
        this._curKeys = computed;
        for (const record of computed.values()) this._everLive.add(record.key);
    }

    // Follow a rename: an object the memory still knows by its *old* key that
    // now carries a new key (same node, name changed). Move the remembered flags
    // from the old key to the new key so `flags()`, `capture` and `savedAs` see
    // the current name, not the orphaned old one. A destroyed object drops out;
    // a reused name is a different object and keeps its own entry.
    private _followRenames(): void {
        const prev = this._prevKeys;
        if (prev === null) return;
        for (const [node, old] of prev) {
            const now = this._curKeys.get(node);
            if (now === undefined) continue;      // destroyed: it drops out
            if (now.key === old.key) continue;     // no rename
            const remembered = this._memory.flagsOf(old.key);
            if (remembered.size === 0) continue;
            // Record the old key's remembered flags under the new key too. The
            // old key stays: undoing the rename must find the flags again.
            const merged = new Set(remembered);
            for (const f of this._memory.flagsOf(now.key)) merged.add(f);
            this._memory.remember(now.key, merged);
        }
        this._prevKeys = null;
    }

    // Compute the current live tree as node → { key, parentKey }. The keys come
    // from {@link keysOf} over the whole tree — one key rule for the store, the
    // file and the tests — and a parent key is the key up to its last `/`
    // (segments escape `/` as `%2F`, so a raw `/` is always the separator).
    private _computeKeys(): Map<T, { key: string; parentKey: string }> {
        const ports = this._ports;
        const keys = keysOf(ports.roots(), ports.name, ports.children);
        const out = new Map<T, { key: string; parentKey: string }>();
        for (const [node, key] of keys) {
            const slash = key.lastIndexOf('/');
            out.set(node, { key, parentKey: slash < 0 ? '' : key.slice(0, slash) });
        }
        return out;
    }

    // Capture the live tree into the memory, per the capture rules. A refresh
    // first, so the keys are current, and the memory key shifts with any rename
    // the tree just underwent.
    private _capture(): void {
        if (this._ports.playing() || this._captureOff) return;
        this._refreshLive();
        this._followRenames();
        const live = this._liveFlags();
        // Record what is flagged now, so a later capture can tell a node that
        // was flagged (and may be forgotten) from a new node reusing the name.
        const nodesByKey = new Map<string, T>();
        for (const [node, record] of this._curKeys) nodesByKey.set(record.key, node);
        for (const key of live.keys()) {
            this._flaggedEver.add(key);
            const node = nodesByKey.get(key);
            if (node !== undefined) this._wasFlagged.add(node as object);
        }
        const forget = this._forgettable(live, nodesByKey);
        // Nothing to capture when every live set and the memory are empty.
        if (!this._hasAnyLive() && this._memory.isEmpty()) return;
        this._memory.capture(live, forget);
    }

    // The keys this capture may forget: a key that was flagged earlier
    // (`_flaggedEver`) and carries nothing now. Per binding plan note #1 (a
    // reused name must not erase a remembered flag) the deletion is allowed
    // ONLY for a key whose own node was flagged in a set earlier:
    //  - a still-live node that was flagged and now is not → forget its key
    //    (the hide → unhide case: the next rebuild must not re-apply it);
    //  - a removed key (no live node) is NEVER forgotten — a destroyed object's
    //    entry must survive so undo (DW-2.1) and a reopen (DW-4.5) find it
    //    again, and so does a renamed-away key (DW-2.2);
    //  - a reused name (a live node that was never flagged) keeps the flag the
    //    object it replaced remembered (DW-2.3 / DW-1.2).
    private _forgettable(
        live: ReadonlyMap<string, ReadonlySet<ViewFlag>>,
        nodesByKey: ReadonlyMap<string, T>,
    ): Set<string> {
        const out = new Set<string>();
        for (const key of this._flaggedEver) {
            const set = live.get(key);
            if (set !== undefined && set.size > 0) continue; // still flagged: keep
            const node = nodesByKey.get(key);
            if (node === undefined) continue;                 // removed/renamed: keep (undo/reopen)
            if (this._wasFlagged.has(node as object)) out.add(key); // was flagged, now not: drop
            // else: reused name, this node was never flagged: keep
        }
        return out;
    }

    private _hasAnyLive(): boolean {
        return this._collapsed.size > 0 || this._hidden.size > 0 || this._locked.size > 0;
    }

    // Refill the live sets from the memory, resolving each key back to a live
    // node. Destroyed objects drop out; keys not live keep their memory entry.
    private _refillFromMemory(): void {
        this._collapsed.clear();
        this._hidden.clear();
        this._locked.clear();
        this._addMemoryToSets();
    }

    // Add the memory's flags to the live sets, by key. A node not live keeps its
    // memory entry but is not in any set (destroyed objects drop out). A node
    // refilled here sat in a live set (via the memory), so it counts as flagged:
    // unflagging it later may forget its key.
    private _addMemoryToSets(): void {
        this._refreshLive();
        for (const [node, record] of this._curKeys) {
            const flags = this._memory.flagsOf(record.key);
            if (flags.size === 0) continue;
            this._wasFlagged.add(node as object);
            this._flaggedEver.add(record.key);
            for (const flag of flags) this._setOf(flag).add(node);
        }
    }

    // Queue a write of `flags` for `path`; returns the chain so a caller can await it.
    private _queueWrite(path: string, flags: SceneFlags): Promise<void> {
        const load = this._load;
        const job: WriteJob = {
            projectId: this._ports.project(),
            path,
            flags,
            load,
            loadWasPending: load !== null && !load.settled,
        };
        this._chain = this._chain.then(() => this._runJob(job)).catch(() => { /* a job never rejects */ });
        return this._chain;
    }

    private async _runJob(job: WriteJob): Promise<void> {
        // 1. Await the open's read the job was created under.
        let loaded: LoadOutcome | null = null;
        if (job.load !== null) {
            loaded = await job.load.promise;
            // 2. When the read was still in flight at creation, fold in its flags.
            if (job.loadWasPending && loaded !== null && !loaded.rejected && !loaded.foreign && loaded.flags !== null) {
                this._mergeInto(job.flags, loaded.flags);
            }
        }
        // 3. A rejected read: no write of this token ever runs.
        if (loaded !== null && loaded.rejected) return;

        // 4. The project must still be the one the job was made in.
        if (job.projectId === null || this._ports.project() !== job.projectId) return;

        // 5. Read the file.
        let text: string | null;
        try {
            text = await this._ports.read();
        } catch {
            this._ports.warn('Could not read the hierarchy state');
            return;
        }
        const result = readHierarchyFile(text);
        if (result.kind === 'foreign') {
            // One warn per project id, then stop — a newer editor's file is kept.
            if (job.projectId !== null && !this._foreignWarned.has(job.projectId)) {
                this._foreignWarned.add(job.projectId);
                this._ports.warn("A newer editor's hierarchy state was kept");
            }
            return;
        }

        // 6. Replace only this path's entry.
        const file = result.file;
        const before = file.scenes[job.path];
        const changed = entryChanged(before, job.flags);
        file.scenes[job.path] = flagsOfScene(job.flags);

        // 7. No change: stop without writing.
        if (!changed) return;

        // 8. Test the project again, then write with no await between.
        if (this._ports.project() !== job.projectId) return;
        try {
            await this._ports.write(writeHierarchyFile(file));
        } catch {
            // 9. A failed write keeps the flags; the next change or save retries.
            this._ports.warn('Could not save the hierarchy state');
        }
    }

    // Fold `other`'s flags for `path` into `target`, de-duplicating keys.
    private _mergeInto(target: SceneFlags, other: SceneFlags): void {
        // `other` holds the flags the open loaded for the very scene this job
        // writes: add each to `target` before the write.
        for (const flag of VIEW_FLAGS) {
            const have = new Set(target[flag]);
            for (const key of other[flag]) have.add(key);
            target[flag] = [...have];
        }
    }
}

// A stored entry equals the new flags when both carry the same keys per list.
function entryChanged(before: SceneFlags | undefined, after: SceneFlags): boolean {
    if (before === undefined) {
        return after.collapsed.length > 0 || after.hidden.length > 0 || after.locked.length > 0;
    }
    const setOf = (list: string[]) => new Set(list);
    for (const flag of VIEW_FLAGS) {
        if (listEqual(setOf(before[flag]), setOf(after[flag]))) continue;
        return true;
    }
    return false;
}

function listEqual(a: Set<string>, b: Set<string>): boolean {
    if (a.size !== b.size) return false;
    for (const x of a) if (!b.has(x)) return false;
    return true;
}
