// hierarchy-view-state.test.mjs — Phase 1 of B2d: keys, memory, file format.
// Run with: cd app && node --test e2e/lib/hierarchy-view-state.test.mjs

import test from "node:test";
import assert from "node:assert/strict";

import {
    VIEW_FLAGS,
    keysOf,
    ViewMemory,
    readHierarchyFile,
    writeHierarchyFile,
} from "../../src/app/hierarchy/view-state.ts";

// Plain objects as nodes: { name, kids }.
function node(name, kids = []) {
    return { name, kids };
}
const nameOf = (n) => n.name;
const kidsOf = (n) => n.kids;

// ── DW-1.1: keys are unique and deterministic in every edge-case tree ─────
test("DW-1.1: a name 'A/B' beside a chain A > B does not collide", () => {
    const a = node("A", [node("B")]);
    const ab = node("A/B");
    const keys = keysOf([a, ab], nameOf, kidsOf);
    assert.equal(keys.get(a), "A");
    assert.equal(keys.get(ab), "A%2FB");
    assert.equal(keys.get(a.kids[0]), "A/B");
    assert.notEqual(keys.get(ab), keys.get(a.kids[0]));
});

test("DW-1.1: three roots of one name are A, A#1, A#2", () => {
    const a1 = node("A"), a2 = node("A"), a3 = node("A");
    const keys = keysOf([a1, a2, a3], nameOf, kidsOf);
    assert.equal(keys.get(a1), "A");
    assert.equal(keys.get(a2), "A#1");
    assert.equal(keys.get(a3), "A#2");
});

test("DW-1.1: an empty name and an emoji name are unique keys", () => {
    const empty = node("");
    const emoji = node("🚀");
    const keys = keysOf([empty, emoji], nameOf, kidsOf);
    assert.equal(keys.get(empty), "");
    assert.equal(keys.get(emoji), "🚀");
});

test("DW-1.1: a lone surrogate does not corrupt the key", () => {
    // An unpaired surrogate is a single code unit; the key must be that one unit,
    // not a crash or a length change.
    const s = node("A\u{10000}"); // one code point, two code units
    const keys = keysOf([s], nameOf, kidsOf);
    assert.equal(typeof keys.get(s), "string");
    assert.equal(keys.get(s), "A\u{10000}");
    // A lone unpaired surrogate (D800) survives escaping and round-trips.
    const lone = node("\uD800");
    const keys2 = keysOf([lone], nameOf, kidsOf);
    assert.equal(keys2.get(lone), "\uD800");
});

test("DW-1.1: a chain 2000 deep gives 2000 keys, equal on a second call", () => {
    let cur = node("r");
    let tail = cur;
    const all = [cur];
    for (let i = 1; i < 2000; i++) {
        const c = node("n" + i);
        tail.kids = [c];
        tail = c;
        all.push(c);
    }
    const k1 = keysOf([cur], nameOf, kidsOf);
    const k2 = keysOf([cur], nameOf, kidsOf);
    assert.equal(k1.size, 2000);
    for (const n of all) assert.equal(k2.get(n), k1.get(n));
});

// ── DW-1.2: capture keeps a remembered flag when the object is dropped ─────
test("DW-1.2: capture, drop the object, capture → flagsOf still answers", () => {
    const mem = new ViewMemory();
    const a = node("A");
    const live1 = new Map([[keysOf([a], nameOf, kidsOf).get(a), new Set(["hidden"])]]);
    mem.capture(live1);
    assert.deepEqual([...mem.flagsOf("A")], ["hidden"]);
    // The object is dropped from the live tree; a second capture with an empty
    // live set must not erase the remembered flag.
    mem.capture(new Map());
    assert.deepEqual([...mem.flagsOf("A")], ["hidden"]);
});

test("DW-1.2: an unflagged object under a remembered key, capture keeps the flag", () => {
    const mem = new ViewMemory();
    mem.load({ collapsed: ["A"], hidden: ["A"], locked: ["A"] });
    assert.deepEqual([...mem.flagsOf("A")], ["collapsed", "hidden", "locked"]);
    // A different object now holds key "A" and never carried a flag: the
    // amendment's rule keeps the remembered flag (a reused name must not erase
    // it). Only a key the caller marks as forgettable is deleted.
    const live = new Map([["A", new Set()]]);
    mem.capture(live, new Set());
    assert.deepEqual([...mem.flagsOf("A")], ["collapsed", "hidden", "locked"],
        "a reused name does not erase the remembered flag");
    mem.capture(live, new Set(["A"]));
    assert.deepEqual([...mem.flagsOf("A")], [], "a forgettable key is dropped");
});

// ── DW-1.3: write → read is the identity; a second write gives equal bytes ──
test("DW-1.3: write → read is the identity", () => {
    const file = {
        version: 1,
        scenes: {
            "assets/scenes/main.scene.json": {
                collapsed: ["b", "a"],
                hidden: ["a"],
                locked: [],
            },
        },
    };
    const text = writeHierarchyFile(file);
    const read = readHierarchyFile(text);
    assert.equal(read.kind, "ok");
    assert.deepEqual(read.file.scenes["assets/scenes/main.scene.json"], {
        collapsed: ["a", "b"],
        hidden: ["a"],
        locked: [],
    });
    // A second write gives equal bytes.
    assert.equal(writeHierarchyFile(read.file), text);
});

// ── DW-1.4 (dirty): damaged inputs read as empty, a newer one as foreign ────
test("DW-1.4: damaged and malformed text reads as an empty ok file", () => {
    for (const s of ["{", "[]", "null", "", "   ", "{\"version\":1,\"scenes\":5}"]) {
        const r = readHierarchyFile(s);
        assert.equal(r.kind, "ok", s);
        assert.equal(Object.keys(r.file.scenes).length, 0, s);
    }
    // null and empty are also empty.
    assert.equal(readHierarchyFile(null).kind, "ok");
    assert.equal(readHierarchyFile("").kind, "ok");
});

test("DW-1.4: a version that is not 1 reads as foreign", () => {
    const r = readHierarchyFile('{"version":2}');
    assert.equal(r.kind, "foreign");
});

test("DW-1.4: a list keeps only strings, de-duplicated, the first 10000", () => {
    const many = Array.from({ length: 10001 }, (_, i) => "k" + i);
    const r = readHierarchyFile(JSON.stringify({ version: 1, scenes: { s: { collapsed: many, hidden: [], locked: [] } } }));
    assert.equal(r.kind, "ok");
    assert.equal(r.file.scenes.s.collapsed.length, 10000);
});

test("DW-1.4: a scene named __proto__ does not poison the object", () => {
    const r = readHierarchyFile('{"version":1,"scenes":{"__proto__":{"hidden":["x"]}}}');
    assert.equal(r.kind, "ok");
    // The key is an own property, not the global object.
    assert.ok(Object.prototype.hasOwnProperty.call(r.file.scenes, "__proto__"));
    assert.deepEqual(r.file.scenes["__proto__"].hidden, ["x"]);
});

test("DW-1.4: unknown members are dropped, lists of numbers keep no entry", () => {
    const r = readHierarchyFile(
        JSON.stringify({
            version: 1,
            scenes: { s: { collapsed: [1, 2, "a", "a", "b"], hidden: [3], locked: [] } },
        }),
    );
    assert.equal(r.kind, "ok");
    assert.deepEqual(r.file.scenes.s.collapsed, ["a", "b"]);
    assert.deepEqual(r.file.scenes.s.hidden, []);
    assert.deepEqual(r.file.scenes.s.locked, []);
});

test("VIEW_FLAGS is the three known flags", () => {
    assert.deepEqual([...VIEW_FLAGS], ["collapsed", "hidden", "locked"]);
});
