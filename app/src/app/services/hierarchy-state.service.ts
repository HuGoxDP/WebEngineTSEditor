import { Injectable, inject, signal } from '@angular/core';
import { Application, type GameObject, type Transform } from 'WebEngineTS';
import { SceneService } from './scene.service';
import { ProjectService } from './project.service';
import {
    ViewStore,
    type SceneFlags,
    type ViewFlag,
    VIEW_FLAGS,
} from '../hierarchy/view-state';

/**
 * The hierarchy view state: the three flags (collapsed, hidden, locked) held
 * by key, so they survive undo, Play, save and reopen.
 *
 * The logic lives in {@link ViewStore} (pure, tested with fake ports); this
 * service wires the store to the engine and the project, and exposes the
 * Angular API the hierarchy panel and the B2f UI use.
 */
@Injectable({ providedIn: 'root' })
export class HierarchyStateService {

    private readonly _scene = inject(SceneService);
    private readonly _project = inject(ProjectService);

    /** Bumped whenever the flags change, so the hierarchy panel refreshes. */
    public readonly revision = signal(0);

    private readonly _store: ViewStore<GameObject>;

    constructor() {
        this._store = new ViewStore<GameObject>({
            roots: () => this._scene.roots(),
            name: (n) => n.name,
            children: (n) => [...this._childrenOf(n)],
            parent: (n) => n.transform.parent?.gameObject ?? null,
            playing: () => Application.isPlaying,
            project: () => this._project.status() === 'open' ? this._project.projectId() : null,
            read: async () => {
                try {
                    return await this._project.readText('.editor/hierarchy.json');
                } catch (err) {
                    // The browser's not-found error; the file is simply absent.
                    if (err instanceof DOMException && err.name === 'NotFoundError') return null;
                    throw err;
                }
            },
            write: (text) => this._project.write('.editor/hierarchy.json', text, false),
            changed: () => this.revision.update(n => n + 1),
            warn: (msg) => console.warn('[Hierarchy] ' + msg),
        });
        this._scene.beforeSnapshot.add((clearing) => this._store.beforeSnapshot(clearing));
        this._scene.afterLoad.add(() => this._store.afterLoad());
    }

    // ── Collapsed ─────────────────────────────────────────────────────

    /** Whether `go` is collapsed. */
    public isCollapsed(go: GameObject): boolean {
        return this._store.has(go, 'collapsed');
    }

    /**
     * Collapses `go` (and, when `recursive`, its descendants). One store call.
     * `recursive` is false by default: collapsing a parent does not collapse
     * its children (Unity's behaviour).
     */
    public setCollapsed(go: GameObject, on: boolean, recursive = false): void {
        const nodes = recursive ? [go, ...this._descendants(go)] : [go];
        this._store.set(nodes, 'collapsed', on);
    }

    /** Expands `go`'s ancestors (not itself). */
    public expandTo(go: GameObject): void {
        const ancestors = this._ancestorsOf(go);
        if (ancestors.length === 0) return;
        this._store.set(ancestors, 'collapsed', false);
    }

    // ── Hidden ────────────────────────────────────────────────────────

    /** Whether `go` is hidden (itself or an ancestor). */
    public isHidden(go: GameObject): boolean {
        return this._store.hasInherited(go, 'hidden');
    }

    /** Whether `go` itself or one of its ancestors is hidden. */
    public isHiddenInScene(go: GameObject): boolean {
        return this._store.hasInherited(go, 'hidden');
    }

    /** Hides or un-hides `go` (not its subtree). */
    public setHidden(go: GameObject, on: boolean): void {
        this._store.set([go], 'hidden', on);
    }

    // ── Locked ────────────────────────────────────────────────────────

    /** Whether `go` is locked (itself or an ancestor). */
    public isLocked(go: GameObject): boolean {
        return this._store.hasInherited(go, 'locked');
    }

    /** Whether `go` itself or one of its ancestors is locked. */
    public isLockedInScene(go: GameObject): boolean {
        return this._store.hasInherited(go, 'locked');
    }

    /** Locks or unlocks `go` (not its subtree). */
    public setLocked(go: GameObject, on: boolean): void {
        this._store.set([go], 'locked', on);
    }

    // ── Store API ─────────────────────────────────────────────────────

    /** The live tree's flags for the open scene, as a `SceneFlags`. */
    public flags(): SceneFlags {
        return this._store.flags();
    }

    /**
     * Points the store at `path` and reads that scene's flags. Never rejects.
     * A `null` path (no scene open) clears the live state.
     */
    public async sceneOpened(path: string | null): Promise<void> {
        await this._store.sceneOpened(path);
    }

    /**
     * Renames the open scene's path to `path` and writes `flags` for it.
     * Resolves when the write has ended. Never rejects.
     */
    public async savedAs(path: string, flags: SceneFlags): Promise<void> {
        await this._store.savedAs(path, flags);
    }

    /** Awaits the write chain so a close or switch settles everything. */
    public async flush(): Promise<void> {
        await this._store.flush();
    }

    // ── internal ──────────────────────────────────────────────────────

    private _childrenOf(go: GameObject): GameObject[] {
        const t: Transform = go.transform;
        const out: GameObject[] = [];
        for (let i = 0; i < t.childCount; i++) out.push(t.getChild(i).gameObject);
        return out;
    }

    private _descendants(go: GameObject): GameObject[] {
        const out: GameObject[] = [];
        const stack = [go];
        while (stack.length > 0) {
            const n = stack.pop()!;
            for (const c of this._childrenOf(n)) {
                out.push(c);
                stack.push(c);
            }
        }
        return out;
    }

    private _ancestorsOf(go: GameObject): GameObject[] {
        const out: GameObject[] = [];
        let t: Transform | null = go.transform.parent;
        while (t !== null) {
            out.push(t.gameObject);
            t = t.parent;
        }
        return out;
    }
}
