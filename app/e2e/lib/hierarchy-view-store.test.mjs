// hierarchy-view-store.test.mjs — Phase 2 of B2d: the ViewStore, on fake ports.
// Run with: cd app && node --test e2e/lib/hierarchy-view-store.test.mjs

import test from "node:test";
import assert from "node:assert/strict";

import {
    ViewMemory,
    ViewStore,
    readHierarchyFile,
    writeHierarchyFile,
} from "../../src/app/hierarchy/view-state.ts";

// ── fake ports ───────────────────────────────────────────────────────────────

// A tree: a list of roots, each { name, parent, kids }. The fake keeps the
// current roots, a project id, the playing flag, the disk text and a write log.
function fake({ roots, project = "P1", playing = false, text = null, onRead, onWrite, warn = [] } = {}) {
    const state = {
        roots,
        project,
        playing,
        text,
        writes: [],
        warn,
        readCalls: 0,
        writeCalls: 0,
    };
    const ports = {
        roots: () => state.roots,
        name: (n) => n.name,
        children: (n) => n.kids,
        parent: (n) => n.parent ?? null,
        playing: () => state.playing,
        project: () => state.project,
        read: async () => {
            state.readCalls++;
            if (onRead) {
                const r = onRead(state);
                if (r instanceof Error) throw r;
                return r ?? state.text;
            }
            return state.text;
        },
        write: async (t) => {
            state.writeCalls++;
            if (onWrite) {
                const r = onWrite(t, state);
                if (r instanceof Error) throw r;
                state.text = r ?? t;
            } else {
                state.text = t;
            }
        },
        changed: () => {},
        warn: (m) => state.warn.push(m),
    };
    return { ports, state };
}

// A node with a key by name-path.
function node(name, parent = null, kids = []) {
    return { name, parent, kids };
}
// Build a tree: roots is an array of names; the first becomes root, the rest
// are its children. Returns { roots, byName }.
function treeOf(rootsNames, { byName = {} } = {}) {
    const roots = [];
    for (const n of rootsNames) {
        const kid = node(n);
        roots.push(kid);
        byName[n] = kid;
    }
    return { roots, byName };
}

function store(f) {
    return new ViewStore(f.ports);
}

// ── DW-2.1: undo — hide A, snapshot, delete A, clear, load with A → A hidden ─
test("DW-2.1: undo a delete keeps A hidden", async () => {
    const t = treeOf(["A", "B"]);
    const f = fake({ roots: t.roots });
    const s = store(f);

    // Open the scene (no file yet).
    await s.sceneOpened("assets/scenes/main.scene.json");
    // Hide A.
    s.set([t.byName.A], "hidden", true);
    // Snapshot (before a delete).
    s.beforeSnapshot(false);
    // Delete A: the tree now has only B.
    f.state.roots = [node("B")];
    // clear() is called on load.
    s.beforeSnapshot(true);
    // loadFromJSON rebuilds A (a fresh object).
    const t2 = treeOf(["A", "B"]);
    f.state.roots = t2.roots;
    s.afterLoad();
    assert.ok(s.has(t2.byName.A, "hidden"), "A is hidden after undo of a delete");
    assert.ok(!s.has(t2.byName.B, "hidden"), "B is not hidden");
});

test("DW-2.1: undo a rename A → B keeps B hidden", async () => {
    const t = treeOf(["A", "Q"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    s.beforeSnapshot(false);
    // Rename A to B in place: the same node object, now keyed under "B".
    t.byName.A.name = "B";
    s.beforeSnapshot(true);
    // The load rebuilds the tree, so the nodes are new objects.
    const t2 = treeOf(["B", "Q"]);
    f.state.roots = t2.roots;
    s.afterLoad();
    assert.ok(s.has(t2.byName.B, "hidden"), "the rename is followed: B is hidden");
    assert.ok(!s.has(t2.byName.Q, "hidden"), "Q is not hidden");
    // Undo the rename: the rebuild brings A back, still hidden.
    const t3 = treeOf(["A", "Q"]);
    f.state.roots = t3.roots;
    s.afterLoad();
    assert.ok(s.has(t3.byName.A, "hidden"), "A is hidden again after undo of the rename");
});


test("DW-2.1: undo a move of A under Q keeps A hidden", async () => {
    const q = node("Q");
    const a = node("A");
    const f = fake({ roots: [q, a] });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    // A is a root, so its key is "A".
    s.set([a], "hidden", true);
    s.beforeSnapshot(false);
    // Move A under Q in place: the same node object, now keyed under "Q/A".
    a.parent = q;
    q.kids = [a];
    f.state.roots = [q];
    s.beforeSnapshot(true);
    // The load rebuilds the tree, so the nodes are new objects.
    const moved = node("A");
    const q2 = node("Q", null, [moved]);
    f.state.roots = [q2];
    s.afterLoad();
    assert.ok(s.has(moved, "hidden"), "the move is followed: A is hidden under Q");
    assert.ok(!s.has(q2, "hidden"), "Q is not hidden");
    // Undo the move: the rebuild puts A back at the root, still hidden.
    const t3 = treeOf(["A"]);
    f.state.roots = t3.roots;
    s.afterLoad();
    assert.ok(s.has(t3.byName.A, "hidden"), "A is hidden again after undo of the move");
});


// ── DW-2.2: save — hide A, rename it B, savedAs, new store loads → B hidden ─
test("DW-2.2: rename a hidden object moves the flag", async () => {
    const t = treeOf(["A"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    // Rename A to B in place, then capture as the editor does before a save.
    t.byName.A.name = "B";
    s.beforeSnapshot(false);
    const flags = s.flags();
    const text = writeHierarchyFile({ version: 1, scenes: { "assets/scenes/main.scene.json": flags } });
    const written = JSON.parse(text).scenes["assets/scenes/main.scene.json"];
    assert.deepEqual(written.hidden, ["B"], "the saved text hides B and has no key A");
    // A new store opens and loads that text: B is hidden in the rebuilt tree.
    const t2 = treeOf(["B"]);
    const f2 = fake({ roots: t2.roots, text });
    const s2 = store(f2);
    await s2.sceneOpened("assets/scenes/main.scene.json");
    assert.ok(s2.has(t2.byName.B, "hidden"), "the reopened scene hides B");
    // The old key stays remembered (a reused name must not erase it); only the
    // saved text drops it.
    const t3 = treeOf(["A"]);
    f.state.roots = t3.roots;
    s.afterLoad();
    assert.ok(s.has(t3.byName.A, "hidden"), "the old key A is still remembered");
});


// ── DW-2.3: reused name — hide A, delete it, create another A, save, reopen ─
test("DW-2.3: a reused name does not inherit the old flag", async () => {
    const t = treeOf(["A", "B"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    s.beforeSnapshot(false);
    // Delete A: the tree now has only B. The remembered flag for "A" stays.
    f.state.roots = [node("B")];
    s.beforeSnapshot(true);
    // Create a new A (a different object, same name). No load happens, so it is
    // not refilled from the memory.
    const t2 = treeOf(["A", "B"]);
    f.state.roots = t2.roots;
    // Save: the text takes live flags only, so it has no entry for the scene.
    await s.savedAs("assets/scenes/main.scene.json", s.flags());
    await s.flush();
    const written = JSON.parse(f.state.text);
    assert.equal(written.scenes["assets/scenes/main.scene.json"], undefined,
        "the saved text has no entry for the scene");
    // Reopen from that text: the new A is not hidden.
    const f2 = fake({ roots: t2.roots, text: f.state.text });
    const s2 = store(f2);
    await s2.sceneOpened("assets/scenes/main.scene.json");
    assert.ok(!s2.has(t2.byName.A, "hidden"), "the reopened A is not hidden");
});
// ── DW-2.4: Play — hide A, snapshot, play, rename, hide C, clear, leave ────
test("DW-2.4: nothing toggled in Play is kept", async () => {
    const t = treeOf(["A", "B"]);
    const f = fake({ roots: t.roots, playing: true });
    const s = store(f);
    // We're in Play. Hide A before Play (this is in edit mode).
    f.state.playing = false;
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    s.beforeSnapshot(false);
    // Now Play: the tree is rebuilt.
    f.state.playing = true;
    const t2 = treeOf(["A", "C"]);
    f.state.roots = t2.roots;
    s.afterLoad();
    // In Play, hide C.
    s.set([t2.byName.C], "hidden", true);
    // Stop: the play tree (with C hidden) is never captured; the load rebuilds
    // the edit tree.
    const t3 = treeOf(["A"]);
    f.state.roots = t3.roots;
    s.beforeSnapshot(true);
    f.state.playing = false;
    s.afterLoad();
    assert.ok(s.has(t3.byName.A, "hidden"), "A is hidden again after Play");
    assert.ok(!s.has(t2.byName.C, "hidden"), "C is not hidden (toggled in Play, dropped)");
});

// ── DW-2.5 (dirty): failed load ─────────────────────────────────────────────
test("DW-2.5: a failed load still keeps the remembered flags", async () => {
    const t = treeOf(["A", "B"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    s.set([t.byName.B], "hidden", true);
    s.beforeSnapshot(false);
    // clear, but the load throws (only A is built, no afterLoad).
    f.state.roots = [node("A")];
    s.beforeSnapshot(true);
    // No afterLoad (the load failed). Snapshot again (before the full load).
    s.beforeSnapshot(false);
    // Full load: both A and B are back.
    const t2 = treeOf(["A", "B"]);
    f.state.roots = t2.roots;
    s.afterLoad();
    assert.ok(s.has(t2.byName.A, "hidden"), "A is hidden");
    assert.ok(s.has(t2.byName.B, "hidden"), "B is hidden");
});

// ── DW-2.6 (dirty): foreign ─────────────────────────────────────────────────
test("DW-2.6: a foreign file is never written, one warn", async () => {
    const t = treeOf(["A"]);
    const foreignText = writeHierarchyFile({ version: 1, scenes: {} }).replace('"version": 1', '"version": 2');
    const f = fake({ roots: t.roots, text: foreignText });
    const s = store(f);
    await s.sceneOpened(null);
    s.set([t.byName.A], "hidden", true);
    await s.savedAs("assets/scenes/main.scene.json", s.flags());
    await s.savedAs("assets/scenes/main.scene.json", s.flags());
    await s.flush();
    // No write happened (the file is foreign).
    assert.equal(f.state.writeCalls, 0, "no write for a foreign file");
    assert.equal(f.state.warn.length, 1, "one warn for the foreign file");
});

test("DW-2.6: a rejected read gives no write", async () => {
    const t = treeOf(["A"]);
    const f = fake({ roots: t.roots, onRead: () => new Error("disk error") });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    await s.savedAs("assets/scenes/main.scene.json", s.flags());
    await s.flush();
    assert.equal(f.state.writeCalls, 0, "no write after a rejected read");
    assert.ok(f.state.warn.length >= 1, "a warn for the rejected read");
});

// ── DW-2.7: other scenes are unchanged ──────────────────────────────────────
test("DW-2.7: saving Y leaves X unchanged", async () => {
    const xText = writeHierarchyFile({
        version: 1,
        scenes: { "assets/scenes/X.scene.json": { collapsed: [], hidden: ["X"], locked: [] } },
    });
    const t = treeOf(["A"]);
    const f = fake({ roots: t.roots, text: xText });
    const s = store(f);
    await s.sceneOpened(null);
    s.set([t.byName.A], "hidden", true);
    await s.savedAs("assets/scenes/Y.scene.json", s.flags());
    await s.flush();
    const read = readHierarchyFile(f.state.text);
    assert.equal(read.kind, "ok");
    assert.ok(read.file.scenes["assets/scenes/X.scene.json"], "X is still in the file");
    assert.deepEqual(read.file.scenes["assets/scenes/X.scene.json"].hidden, ["X"], "X is unchanged");
    assert.ok(read.file.scenes["assets/scenes/Y.scene.json"], "Y was added");
});

// ── DW-2.8 (dirty): project switch ──────────────────────────────────────────
test("DW-2.8: a project switch between read and write drops the write", async () => {
    const t = treeOf(["A"]);
    let readPhase = 0;
    const f = fake({
        roots: t.roots,
        onRead: (state) => {
            readPhase++;
            if (readPhase === 1) return null; // the open's read
            // The write's read: the project has switched.
            state.project = "P2";
            return null;
        },
        onWrite: (text, state) => {
            state.project = null; // the project is closed
        },
    });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    // The write job was created under P1. The project is now P2.
    await s.savedAs("assets/scenes/main.scene.json", s.flags());
    await s.flush();
    assert.equal(f.state.writeCalls, 0, "no write after a project switch");
});

// ── DW-2.9: order — two opens in the wrong order ───────────────────────────
// The plan's claim: two opens in the wrong order → the later call wins (the
// stale answer is dropped), and a savedAs issued before the read answered keeps
// the loaded flags instead of overwriting them with an empty set.
test("DW-2.9: the later open wins and the stale answer is dropped", async () => {
    const main = "assets/scenes/main.scene.json";
    const t = treeOf(["A", "X"]);
    const fileWith = list => writeHierarchyFile({
        version: 1, scenes: { [main]: { collapsed: [], hidden: list, locked: [] } },
    });
    let reads = 0;
    let resolveFirst;
    const f = fake({
        roots: t.roots,
        onRead: () => {
            reads++;
            // The first open is slow and carries ["X"]; the second is fast and
            // carries ["A"].
            if (reads === 1) return new Promise((r) => { resolveFirst = r; });
            return fileWith(["A"]);
        },
    });
    const s = store(f);
    const p1 = s.sceneOpened(main);   // slow: carries X
    const p2 = s.sceneOpened(main);   // fast: carries A, supersedes the first
    await p2;
    assert.deepEqual(s.flags().hidden, ["A"], "the later open's flags are applied");
    // The first open's read resolves late, with a file carrying ["X"]. Its token
    // is stale, so the answer must be dropped: X never becomes hidden.
    resolveFirst(fileWith(["X"]));
    await p1;
    assert.deepEqual(s.flags().hidden, ["A"], "the stale answer was dropped, not applied");
});

test("DW-2.9: a save issued before the open answered keeps the loaded flags", async () => {
    const main = "assets/scenes/main.scene.json";
    const t = treeOf(["A", "B"]);
    const text = writeHierarchyFile({
        version: 1, scenes: { [main]: { collapsed: [], hidden: ["A"], locked: [] } },
    });
    let reads = 0;
    let resolveRead;
    const f = fake({
        roots: t.roots,
        onRead: (state) => {
            reads++;
            // The open's read is slow; every later read (the save job's) is fast.
            if (reads === 1) return new Promise((r) => { resolveRead = r; });
            return state.text;
        },
    });
    const s = store(f);
    const open = s.sceneOpened(main);
    // The read is still pending, so the flags stand empty. Save them anyway: the
    // job must fold in the flags the open brings, not overwrite them with {}.
    const saved = s.savedAs(main, s.flags());
    // The open's read answers now: the file hides A.
    resolveRead(text);
    await open;
    await saved;
    await s.flush();
    const written = JSON.parse(f.state.text).scenes[main];
    assert.deepEqual(written.hidden, ["A"], "the loaded flag was kept, not overwritten");
    assert.deepEqual(s.flags().hidden, ["A"], "the store now holds the loaded flags");
});

// ── DW-2.10: no write when there are no flags and no file ─────────────────
test("DW-2.10: open and save with no flags and no file → no write", async () => {
    const t = treeOf(["A", "B"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    // No flags set. savedAs with empty flags.
    await s.savedAs("assets/scenes/main.scene.json", s.flags());
    await s.flush();
    assert.equal(f.state.writeCalls, 0, "no write with empty flags and no file");
});

test("DW-2.10: save with unchanged flags → no write", async () => {
    const t = treeOf(["A"]);
    const text = writeHierarchyFile({
        version: 1,
        scenes: { "assets/scenes/main.scene.json": { collapsed: [], hidden: ["A"], locked: [] } },
    });
    const f = fake({ roots: t.roots, text });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    // The loaded flags have A hidden. savedAs with the same flags.
    await s.savedAs("assets/scenes/main.scene.json", s.flags());
    await s.flush();
    assert.equal(f.state.writeCalls, 0, "no write with unchanged flags");
});

// ── DW-2.11 (dirty): a rejected write ───────────────────────────────────────
test("DW-2.11: a rejected write keeps the state, one warn", async () => {
    const t = treeOf(["A"]);
    let writeFails = true;
    const f = fake({
        roots: t.roots,
        onWrite: (text, state) => {
            if (writeFails) return new Error("write failed");
            state.text = text;
            return text;
        },
    });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    // set() queued a write; it failed.
    await s.flush();
    assert.equal(f.state.writeCalls, 1, "one write attempt (from set)");
    assert.ok(f.state.warn.length >= 1, "a warn for the failed write");
    // The state is kept: A is still hidden in the sets.
    assert.ok(s.has(t.byName.A, "hidden"), "the state is kept after a failed write");
    // The next change queues a write; it succeeds.
    writeFails = false;
    s.set([t.byName.A], "hidden", false);
    await s.flush();
    // The second set() is "hidden off" — the entry equals the stored one (empty),
    // so the write is skipped (DW-2.10). writeCalls stays 1.
    assert.equal(f.state.writeCalls, 1, "no write when the entry is unchanged");
    assert.equal(f.state.warn.length, 1, "still one warn total");
    // A real change writes.
    s.set([t.byName.A], "locked", true);
    await s.flush();
    assert.equal(f.state.writeCalls, 2, "the next real change writes");
});

// ── DW-2.12: sceneOpened(Y) clears X's flags before its promise settles ────
test("DW-2.12: sceneOpened(Y) clears X's flags; a set queues a job for Y", async () => {
    const t = treeOf(["A"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    // Open X.
    await s.sceneOpened("X");
    s.set([t.byName.A], "hidden", true);
    // Open Y (the synchronous part clears X's flags).
    const pY = s.sceneOpened("Y");
    // A set in this moment queues a job for Y, not for X.
    s.set([t.byName.A], "hidden", true);
    await pY;
    await s.flush();
    // The write is for Y.
    assert.ok(f.state.text !== null, "a write happened");
    const read = readHierarchyFile(f.state.text);
    assert.ok(read.file.scenes["Y"], "the write is for Y, not X");
});

// ── has / hasInherited ───────────────────────────────────────────────────────
test("has: a node's own flag", () => {
    const t = treeOf(["A"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    s.set([t.byName.A], "hidden", true);
    assert.ok(s.has(t.byName.A, "hidden"), "A has the hidden flag");
    assert.ok(!s.has(t.byName.A, "locked"), "A does not have the locked flag");
});

test("hasInherited: an ancestor's flag is inherited", () => {
    const a = node("A");
    const b = node("B");
    b.parent = a;
    a.kids = [b];
    const f = fake({ roots: [a] });
    const s = store(f);
    s.set([a], "hidden", true);
    assert.ok(s.hasInherited(b, "hidden"), "B inherits A's hidden flag");
    assert.ok(!s.has(b, "hidden"), "B does not have the flag itself");
});

// ── keys: duplicate names are distinct keys ──────────────────────────────────
test("duplicate names get distinct keys: only the flagged sibling is hidden", async () => {
    const root = node("A");
    const r = node("R");
    const first = node("A", r);
    const second = node("A", r);
    r.kids = [first, second];
    const f = fake({ roots: [root, r] });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    // Keys: root "A", "R/A", "R/A#1" — the third name is not the first.
    s.set([second], "hidden", true);
    assert.deepEqual(s.flags().hidden, ["R/A#1"], "the second sibling is keyed R/A#1");
    assert.ok(s.has(second, "hidden"), "the second sibling is hidden");
    assert.ok(!s.has(first, "hidden"), "the first sibling is not hidden");
    assert.ok(!s.has(root, "hidden"), "the same-named root is not hidden");
    // A load rebuilds the tree: the flag comes back on the second sibling only.
    s.beforeSnapshot(false);
    const r2 = node("R");
    const first2 = node("A", r2);
    const second2 = node("A", r2);
    r2.kids = [first2, second2];
    const root2 = node("A");
    f.state.roots = [root2, r2];
    s.afterLoad();
    assert.ok(s.has(second2, "hidden"), "the rebuilt second sibling is hidden");
    assert.ok(!s.has(first2, "hidden"), "the rebuilt first sibling is not hidden");
    assert.ok(!s.has(root2, "hidden"), "the rebuilt root is not hidden");
});

// ── Plan #1 (second review 2026-11-30): capture forgets a memory entry only
// for a key whose node was flagged in a live set before the load. A flag
// turned off and then reloaded is not re-applied; a reused name keeps a
// remembered flag for another object; a removed node's entry is dropped. ─────

// (a) hide A, unhide A, then a rebuild → A is visible again and the memory no
// longer holds it. Before the fix, the next rebuild re-applied hidden to A.
test("Plan #1 (a): unflagged node is not re-applied on the next rebuild", async () => {
    const t = treeOf(["A", "B"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    // A is hidden: the file now records it.
    assert.deepEqual(s.flags().hidden, ["A"]);
    // Unhide A: the flag is off for this node.
    s.set([t.byName.A], "hidden", false);
    assert.deepEqual(s.flags().hidden, [], "unhiding A records no hidden key");
    // Snapshot (beforeSnapshot(true) turns capture off until a load); the tree
    // is rebuilt, and the store refills the live sets from the memory.
    f.state.roots = [node("A"), node("B")];
    s.beforeSnapshot(true);
    const t2 = treeOf(["A", "B"]);
    f.state.roots = t2.roots;
    s.afterLoad();
    // After the rebuild, A must be visible: a node that was unflagged is not
    // remembered. Before the fix this was hidden again.
    assert.ok(!s.has(t2.byName.A, "hidden"), "A is visible after a rebuild");
    assert.ok(!s.has(t2.byName.B, "hidden"), "B is not hidden");
    // The memory no longer holds A: a rebuild with a fresh load drops it.
    const t3 = treeOf(["A", "B"]);
    f.state.roots = t3.roots;
    s.afterLoad();
    assert.ok(!s.has(t3.byName.A, "hidden"), "A is still visible after a second rebuild");
});

// (b) the plan's reused-name case: a remembered flag for key K survives the
// removal of the node that held it, and a NEW node that resolves to the same
// key K keeps that flag (the entry was not erased).
test("Plan #1 (b): a reused name keeps the remembered flag for key K", async () => {
    // Start with K flagged and some other node B live.
    const t = treeOf(["K", "B"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.K], "hidden", true);
    // Remove K (and B) and add a NEW node that also resolves to key "K".
    // The new K is a fresh object; it has never carried the flag.
    const t2 = treeOf(["K", "B"]);
    f.state.roots = t2.roots;
    // Snapshot, then load the new tree: the key "K" is now a fresh node.
    s.beforeSnapshot(true);
    s.afterLoad();
    // The remembered flag for "K" must still apply to the new node.
    assert.ok(s.has(t2.byName.K, "hidden"),
        "the reused name K keeps the remembered flag (entry not erased)");
});

// (c) drop-node case: a flagged node that is removed leaves no key in the
// saved flags (a destroyed object is not in the live tree, so the file cannot
// see it — DW-4.4b / DW-2.3), while the memory keeps its entry so an undo can
// restore it (DW-1.2 "drop the object, capture → flagsOf still answers";
// DW-2.1). A memory entry is forgotten only for a still-live node that was
// flagged and then unflagged (case a); a removed node is never forgotten.
test("Plan #1 (c): a removed node leaves no saved entry but is kept for undo", async () => {
    const t = treeOf(["A", "B"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    // Remove A: a plain capture sees it gone from the live tree.
    f.state.roots = [node("B")];
    s.beforeSnapshot(false);
    // The saved flags carry no key for the destroyed A: the live tree is the
    // truth, so nothing remembers removed A for the file.
    assert.deepEqual(s.flags().hidden, [], "no saved hidden key for the removed A");
    // The memory still remembers A, so an undo that rebuilds it re-applies the
    // flag (DW-1.2, DW-2.1): a removed node is not erased from the memory.
    const t2 = treeOf(["A", "B"]);
    f.state.roots = t2.roots;
    s.afterLoad();
    assert.ok(s.has(t2.byName.A, "hidden"), "the undo of the removal restores A hidden");
    assert.ok(!s.has(t2.byName.B, "hidden"), "B is not hidden");
});

// (d) a save between the hide and the unhide must not pin A: it was live and is
// unflagged now, so the next load does not re-apply hidden to it.
test("Plan #1 (d): a save between hide and unhide does not re-apply the flag", async () => {
    const t = treeOf(["A", "B"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    s.beforeSnapshot(false); // a normal save mid-way records A as hidden
    s.set([t.byName.A], "hidden", false);
    s.beforeSnapshot(true); // then a clearing snapshot before the reload
    const t2 = treeOf(["A", "B"]);
    f.state.roots = t2.roots;
    s.afterLoad();
    assert.ok(!s.has(t2.byName.A, "hidden"), "A stays visible after the reload");
});

// (e) hide, unhide, hide again: the flag is on again, so the reload re-applies
// it. The toggle-off is not remembered as an erasure of the live key.
test("Plan #1 (e): a re-hidden node is hidden again after the reload", async () => {
    const t = treeOf(["A", "B"]);
    const f = fake({ roots: t.roots });
    const s = store(f);
    await s.sceneOpened("assets/scenes/main.scene.json");
    s.set([t.byName.A], "hidden", true);
    s.set([t.byName.A], "hidden", false);
    s.set([t.byName.A], "hidden", true);
    s.beforeSnapshot(true);
    const t2 = treeOf(["A", "B"]);
    f.state.roots = t2.roots;
    s.afterLoad();
    assert.ok(s.has(t2.byName.A, "hidden"), "A is hidden again after the reload");
    assert.ok(!s.has(t2.byName.B, "hidden"), "B is not hidden");
});

// flagsOf hands out a copy: a caller mutating the returned set cannot corrupt
// the memory (the review's finding 2).
test("flagsOf returns a copy, never the memory's own set", () => {
    const m = new ViewMemory();
    m.capture(new Map([["A", new Set(["hidden"])]]));
    const got = m.flagsOf("A");
    assert.deepEqual([...got], ["hidden"], "the remembered flag is returned");
    got.add("locked"); // a caller's `ReadonlySet` is only readonly to TypeScript
    assert.deepEqual([...m.flagsOf("A")], ["hidden"], "the memory did not change");
    assert.equal(m.flagsOf("missing").size, 0, "an unknown key answers an empty set");
});
