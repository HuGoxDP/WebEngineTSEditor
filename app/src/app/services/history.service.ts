import { Injectable, inject, signal } from '@angular/core';
import { SceneSerializer, type SerializedScene } from 'WebEngineTS';
import { SceneService } from './scene.service';
import { SelectionService } from './selection.service';
import { PlayModeService } from './play-mode.service';

interface HistoryEntry {
    label: string;
    snapshot: SerializedScene;
    /** performance.now() when this entry was last (re-)created. */
    time: number;
}

/**
 * Editor undo/redo stack based on whole-scene snapshots.
 *
 * @remarks
 * Every mutating editor action wraps itself in {@link record} which takes
 * a snapshot BEFORE the action runs and pushes it onto the undo stack.
 * Calling {@link undo} rewinds to the previous snapshot by reloading it;
 * {@link redo} moves forward again.
 *
 * **Coalescing:** consecutive `record(label, action)` calls with the same
 * label inside a 500 ms window do NOT push a new snapshot — they only run
 * the action. The first edit's pre-state stays the undo target, so
 * dragging a slider or typing into an input produces a single undo step
 * for the whole edit "session" instead of one per keystroke.
 *
 * Snapshot-based history is coarser than a command pattern but handles
 * every possible mutation uniformly (create, delete, rename, transform,
 * component add/remove, field edits) without per-action bookkeeping.
 */
@Injectable({ providedIn: 'root' })
export class HistoryService {

    /** Maximum retained snapshots (oldest are discarded). */
    public static readonly MAX = 30;

    /** Window in ms — same-label `record` calls within this window coalesce. */
    public static readonly COALESCE_MS = 500;

    private readonly _scene = inject(SceneService);
    private readonly _selection = inject(SelectionService);
    private readonly _play = inject(PlayModeService);

    private _undoStack: HistoryEntry[] = [];
    private _redoStack: HistoryEntry[] = [];

    /** True if an undo is available. Drives toolbar button state. */
    public readonly canUndo = signal(false);
    /** True if a redo is available. */
    public readonly canRedo = signal(false);

    /**
     * Counts every change to the scene: an edit, an undo, a redo, a reload.
     *
     * Only ever goes up. `DocumentService` remembers the value at the last save,
     * and "unsaved" is the two being different — which `canUndo` cannot say,
     * because it stays true after a save and false after loading a scene that
     * was then edited and undone.
     */
    public readonly revision = signal(0);

    /**
     * Captures the current scene, runs `action`, clears redo.
     *
     * Consecutive calls with the same `label` within {@link COALESCE_MS}
     * don't push a new snapshot — they extend the previous edit session.
     *
     * `coalesce: false` closes that window for this edit: a create is its own
     * undo step even when the same kind is created twice inside the window
     * (B1 phase 1's 3D Object menu).
     */
    public record(label: string, action: () => void, options?: { coalesce?: boolean }): void {
        // Play runs on a snapshot of this scene: a step recorded from the
        // simulated world would undo a Stop by loading that world into the
        // editor. The action still runs, it just leaves no entry and no
        // revision bump — the document is as saved as it was before Play.
        if (this._play.isPlaying()) {
            action();
            return;
        }
        const now = performance.now();
        const last = this._undoStack[this._undoStack.length - 1];
        const coalesce = options?.coalesce === false
            ? false
            : !!last
                && last.label === label
                && (now - last.time) < HistoryService.COALESCE_MS;

        let snapshotPushed = false;
        if (!coalesce) {
            const snap = this._scene.serialize();
            this._push(label, snap, now);
            snapshotPushed = true;
        } else {
            // Refresh the timestamp so further edits keep coalescing.
            last.time = now;
        }
        try {
            action();
        } catch (err) {
            if (snapshotPushed) {
                this._undoStack.pop();
                this._refreshFlags();
            }
            throw err;
        }
        // Coalesced edits push nothing, but they do change the scene.
        this.revision.update(n => n + 1);
    }

    /**
     * Pushes an undo entry for a change that has already started, from a snapshot
     * taken before it did — a gizmo drag, which mutates the scene directly rather
     * than through {@link record}.
     */
    public pushSnapshot(label: string, snapshot: SerializedScene): void {
        // A gizmo drag during Play mutates the play world; its pre-drag snapshot
        // must not become an undo step (see {@link record}).
        if (this._play.isPlaying()) return;
        this._push(label, snapshot, performance.now());
        this.revision.update(n => n + 1);
    }

    /**
     * Forces the next `record(label, …)` to start a fresh undo entry
     * even if it lands within the coalesce window.
     *
     * Call this from blur / pointer-up / selection-change events to end
     * the current "edit session" cleanly.
     */
    public commitPendingEdit(): void {
        const last = this._undoStack[this._undoStack.length - 1];
        if (last) last.time = 0;
    }

    /** Rewinds one step. No-op if the stack is empty. */
    public undo(): void {
        if (this._play.isPlaying()) return;
        const entry = this._undoStack.pop();
        if (!entry) return;
        const current = this._scene.serialize();
        this._redoStack.push({ label: entry.label, snapshot: current, time: performance.now() });
        this._applySnapshot(entry.snapshot);
        this._refreshFlags();
    }

    /** Re-applies the last undone action. No-op if nothing to redo. */
    public redo(): void {
        if (this._play.isPlaying()) return;
        const entry = this._redoStack.pop();
        if (!entry) return;
        const current = this._scene.serialize();
        this._undoStack.push({ label: entry.label, snapshot: current, time: performance.now() });
        this._applySnapshot(entry.snapshot);
        this._refreshFlags();
    }

    /** Drops all history (used on New / Open). */
    public clear(): void {
        this._undoStack = [];
        this._redoStack = [];
        this._refreshFlags();
    }

    // ── internal ─────────────────────────────────────────────────────

    private _push(label: string, snap: SerializedScene, time: number): void {
        this._undoStack.push({ label, snapshot: snap, time });
        if (this._undoStack.length > HistoryService.MAX) {
            this._undoStack.shift();
        }
        this._redoStack = [];
        this._refreshFlags();
    }

    private _applySnapshot(snap: SerializedScene): void {
        this._selection.clear();
        this._scene.loadFromJSON(snap);
    }

    private _refreshFlags(): void {
        this.revision.update(n => n + 1);
        this.canUndo.set(this._undoStack.length > 0);
        this.canRedo.set(this._redoStack.length > 0);
    }
}
