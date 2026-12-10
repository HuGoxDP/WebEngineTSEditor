import { Injectable, signal } from '@angular/core';
import {
    GameObject,
    SceneManager,
    SceneSerializer,
    type SerializedScene,
} from 'WebEngineTS';

/**
 * Editor-side wrapper over the engine's scene.
 *
 * Exposes a revision signal that bumps whenever the scene structure
 * changes (GameObjects added / removed / re-parented). Components that
 * render the hierarchy subscribe via `effect` on this signal.
 */
@Injectable({ providedIn: 'root' })
export class SceneService {

    /** Bumped whenever the hierarchy changes. Pure integer counter. */
    public readonly revision = signal(0);

    /** Current list of root GameObjects (captured on each revision). */
    public readonly roots = signal<GameObject[]>([]);

    /**
     * Runs before a scene is snapshotted or cleared: `clearing` is true when
     * the snapshot is for a `clear()` (undo, Play, project switch) and false
     * when it is for a `serialize()` (Save, undo history).
     */
    public readonly beforeSnapshot = new Set<(clearing: boolean) => void>();

    /** Runs after a `loadFromJSON` has replaced the scene contents. */
    public readonly afterLoad = new Set<() => void>();

    constructor() {
        this._refresh();
    }

    /** Creates a new empty GameObject at the scene root. */
    public createEmpty(name: string = 'GameObject'): GameObject {
        const go = new GameObject(name);
        this._refresh();
        return go;
    }

    /**
     * Removes a GameObject from the scene, now.
     *
     * `destroy()` defers to the end of the engine's frame, and the editor never
     * runs the engine's loop — so a deferred destroy never happened: Delete left
     * the object in the hierarchy, and every undo left the rebuilt scene next to
     * the old one. This is what Unity's editor code uses `DestroyImmediate` for.
     */
    public destroy(go: GameObject): void {
        go.destroyImmediate();
        this._refresh();
    }

    /** Renames a GameObject and refreshes the hierarchy. */
    public rename(go: GameObject, name: string): void {
        go.name = name;
        this._refresh();
    }

    /** Call after external mutations so panels refresh. */
    public notify(): void {
        this._refresh();
    }

    /** Removes every GameObject from the active scene. */
    public clear(): void {
        for (const cb of this.beforeSnapshot) {
            try { cb(true); } catch (err) { console.error('[SceneService] beforeSnapshot(true)', err); }
        }
        for (const go of [...SceneManager.activeScene.getRootGameObjects()]) {
            go.destroyImmediate();
        }
        this._refresh();
    }

    /** Serializes the active scene to a JSON snapshot. */
    public serialize(): SerializedScene {
        for (const cb of this.beforeSnapshot) {
            try { cb(false); } catch (err) { console.error('[SceneService] beforeSnapshot(false)', err); }
        }
        return SceneSerializer.serializeScene(SceneManager.activeScene);
    }

    /** Replaces the active scene contents with the given snapshot. */
    public loadFromJSON(json: SerializedScene): void {
        this.clear();
        let deserialized = false;
        try {
            SceneSerializer.deserializeScene(json);
            deserialized = true;
        } catch (err) {
            console.error('[SceneService] loadFromJSON: deserialize failed', err);
        }
        // The tree signal must carry the new contents before the load listeners
        // run: the hierarchy state resolves its remembered keys on that tree.
        this._refresh();
        if (deserialized) {
            for (const cb of this.afterLoad) {
                try { cb(); } catch (err) { console.error('[SceneService] afterLoad', err); }
            }
        }
    }

    private _refresh(): void {
        this.roots.set([...SceneManager.activeScene.getRootGameObjects()]);
        this.revision.update(n => n + 1);
    }
}
