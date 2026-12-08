// hierarchy-tree-drop.test.mjs — pure drop and selection maths for the Hierarchy panel.
// Run with: cd app && node --test e2e/lib/hierarchy-tree-drop.test.mjs

import test from "node:test";
import assert from "node:assert/strict";

import {
    dropZone,
    isSelfOrAncestor,
    topLevel,
    inTreeOrder,
    resolveDrop,
    finalOrder,
} from "../../src/app/hierarchy/tree-drop.ts";

// Model: Map<number|null, number[]> of children, keyed by parent id (null = the scene roots).
// Nodes are integers 0..n-1, so identity comparison is enough.
function makeModel(parentOf) {
    const childrenOf = new Map();
    childrenOf.set(null, []);
    for (const [id, parent] of parentOf) {
        if (!childrenOf.has(parent)) childrenOf.set(parent, []);
        childrenOf.get(parent).push(id);
    }
    const adapter = {
        parent: (n) => parentOf.has(n) ? (parentOf.get(n) ?? null) : null,
        children: (p) => childrenOf.get(p) ?? [],
    };
    return { parentOf, childrenOf, adapter };
}

// Flat root list a,b,c,d,e.
function flatModel() {
    const parentOf = new Map([
        ["a", null],
        ["b", null],
        ["c", null],
        ["d", null],
        ["e", null],
    ]);
    return makeModel(parentOf);
}

// Hierarchy used by the resolveDrop / dirty-case tests:
//   roots: R, Z ; R -> P, Q ; P -> A, B, C ; A -> D
function deepModel() {
    const parentOf = new Map([
        ["R", null],
        ["Z", null],
        ["P", "R"],
        ["Q", "R"],
        ["A", "P"],
        ["B", "P"],
        ["C", "P"],
        ["D", "A"],
    ]);
    return makeModel(parentOf);
}

test("DW-1.1: dropZone thresholds at height 20", () => {
    const cases = [
        [0, "above"],
        [4.9, "above"],
        [5, "into"],
        [15, "into"],
        [15.1, "below"],
        [20, "below"],
    ];
    for (const [offset, expected] of cases) {
        assert.equal(dropZone(offset, 20), expected, `offsetY=${offset}`);
    }
});

test("DW-1.2: topLevel, inTreeOrder, isSelfOrAncestor", () => {
    const { adapter } = deepModel();

    // isSelfOrAncestor is true for the node itself and for any real ancestor.
    assert.equal(isSelfOrAncestor("A", "A", adapter), true);
    assert.equal(isSelfOrAncestor("P", "A", adapter), true);
    assert.equal(isSelfOrAncestor("R", "C", adapter), true);
    assert.equal(isSelfOrAncestor("A", "P", adapter), false);
    assert.equal(isSelfOrAncestor("B", "C", adapter), false);

    // A node with an ancestor in the list is dropped; duplicates drop to the first one; input order kept.
    assert.deepEqual(topLevel(["A", "P"], adapter), ["P"]);
    assert.deepEqual(topLevel(["C", "A", "B"], adapter), ["C", "A", "B"]);
    assert.deepEqual(topLevel(["Z", "R"], adapter), ["Z", "R"]);
    assert.deepEqual(topLevel(["A", "A", "B"], adapter), ["A", "B"]);

    // inTreeOrder = topLevel, walked depth-first from the roots.
    assert.deepEqual(inTreeOrder(["C", "A", "B"], adapter), ["A", "B", "C"]);
    assert.deepEqual(inTreeOrder(["Z", "R"], adapter), ["R", "Z"]);
    assert.deepEqual(inTreeOrder(["Z", "R", "C"], adapter), ["R", "Z"]);
});

test("DW-1.3: resolveDrop across every zone and position", () => {
    const { adapter } = deepModel();
    const one = (x) => [x];
    const expect = (dragged, target, zone, expanded, want) => {
        const got = resolveDrop(dragged, target, zone, expanded, adapter);
        assert.deepEqual(got, want, `${zone} on ${String(target)} (expanded=${expanded})`);
    };

    // First / middle / last child of P.
    expect(one("A"), "A", "above", false, { parent: "P", index: 0 });
    expect(one("B"), "B", "above", false, { parent: "P", index: 1 });
    expect(one("C"), "C", "above", false, { parent: "P", index: 2 });
    expect(one("A"), "B", "into", false, { parent: "B", index: 0 });
    expect(one("B"), "P", "into", false, { parent: "P", index: 3 });
    // below: an expanded parent with children lands inside it at index 0.
    expect(one("B"), "P", "below", true, { parent: "P", index: 0 });
    // a collapsed parent (or one with no children) lands next to it among its siblings.
    expect(one("B"), "P", "below", false, { parent: "R", index: 1 });
    expect(one("B"), "Q", "below", false, { parent: "R", index: 2 });

    // A root.
    expect(one("Z"), "R", "above", false, { parent: null, index: 0 });
    expect(one("Z"), "R", "into", false, { parent: "R", index: 2 });
    expect(one("Z"), "R", "below", true, { parent: "R", index: 0 });

    // Empty space drops into the scene roots.
    expect(one("Z"), null, "into", false, { parent: null, index: 2 });
    expect(one("Z"), null, "below", false, { parent: null, index: 2 });

    // A non-empty drag is required.
    assert.equal(resolveDrop([], "P", "into", false, adapter), null);
});

test("DW-1.4: finalOrder examples on children a,b,c,d,e", () => {
    const { adapter } = flatModel();
    const run = (dragged, drop) => finalOrder(dragged, drop, adapter);
    const names = (x) => (x === null ? null : [...x]);

    assert.deepEqual(names(run(["b"], { parent: null, index: 4 })), ["a", "c", "d", "b", "e"]); // b below d
    assert.deepEqual(names(run(["d"], { parent: null, index: 1 })), ["a", "d", "b", "c", "e"]); // d above b
    assert.deepEqual(names(run(["a", "c"], { parent: null, index: 4 })), ["b", "d", "a", "c", "e"]); // a and c below d
    assert.deepEqual(names(run(["c"], { parent: null, index: 5 })), ["a", "b", "d", "e", "c"]); // c into its own parent (end)
    assert.equal(run(["b"], { parent: null, index: 1 }), null); // b below a: already there
});

test("DW-1.5 (dirty): dropping into, under or over a dragged node is null", () => {
    const { adapter } = deepModel();
    // Onto itself, onto a child and onto a grandchild of the dragged node.
    assert.equal(resolveDrop(["P"], "P", "into", false, adapter), null);
    assert.equal(resolveDrop(["P"], "A", "into", false, adapter), null);
    assert.equal(resolveDrop(["P"], "D", "into", false, adapter), null);
    // Above a child of the dragged node: the resulting parent is the dragged node.
    assert.equal(resolveDrop(["P"], "A", "above", false, adapter), null);
    // A drag that spans the subtree: dropping into its own root parent is refused.
    assert.equal(resolveDrop(["R"], "P", "into", false, adapter), null);
    // Empty drag is always null.
    assert.equal(resolveDrop([], "P", "into", false, adapter), null);
    assert.equal(resolveDrop([], null, "below", false, adapter), null);
});

// A small deterministic LCG; no Math.random.
function lcg(seed) {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

function randomTree(rand, count) {
    const parentOf = new Map([[0, null]]);
    for (let i = 1; i < count; i++) {
        const parent = rand() < 0.2 ? null : Math.floor(rand() * i);
        parentOf.set(i, parent);
    }
    return parentOf;
}

function applyDrop(state, drop, order, dragged) {
    for (const key of [...state.childrenOf.keys()]) {
        state.childrenOf.set(key, state.childrenOf.get(key).filter((n) => !dragged.includes(n)));
    }
    state.childrenOf.set(drop.parent, [...order]);
    state.parentOf.clear();
    for (const [key, list] of state.childrenOf) {
        for (const n of list) state.parentOf.set(n, key);
    }
}

function verifyState(state, count) {
    const seen = [];
    for (const list of state.childrenOf.values()) seen.push(...list);
    assert.equal(seen.length, count, "no node lost or repeated");
    const set = new Set(seen);
    assert.equal(set.size, count, "no duplicate node");
    for (const [key, list] of state.childrenOf) {
        for (const n of list) assert.equal(state.parentOf.get(n), key, "parentOf consistent");
    }
    // No cycle: every node reaches the roots within count parent hops.
    for (let id = 0; id < count; id++) {
        let cur = id;
        let hops = 0;
        for (; hops <= count; hops++) {
            const p = state.parentOf.get(cur);
            if (p === null) break;
            cur = p;
        }
        assert(hops <= count, "no cycle: node reached a root");
    }
}

test("DW-1.6: property test over 500 seeded random trees", () => {
    let applied = 0;
    for (let seed = 0; seed < 500; seed++) {
        const rand = lcg(seed);
        const count = 1 + Math.floor(rand() * 20); // 1..20 nodes
        const state = makeModel(randomTree(rand, count));
        const { adapter } = state;

        const draggedCount = 1 + Math.floor(rand() * Math.min(4, count));
        const pool = [];
        for (let i = 0; i < count; i++) pool.push(i);
        const dragged = [];
        for (let i = 0; i < draggedCount; i++) {
            const taken = pool.splice(Math.floor(rand() * pool.length), 1)[0];
            dragged.push(taken);
        }

        const target = rand() < 0.2 ? null : Math.floor(rand() * count);
        const zones = ["above", "into", "below"];
        const zone = zones[Math.floor(rand() * zones.length)];
        const expanded = rand() < 0.5;

        const drop = resolveDrop(dragged, target, zone, expanded, adapter);
        if (drop === null) continue; // an invalid drop: nothing to apply

        const order = finalOrder(dragged, drop, adapter);
        if (order === null) continue; // a no-op: the model already had this order
        applyDrop(state, drop, order, dragged);
        verifyState(state, count);
        applied++;
    }
    assert.ok(applied >= 50, `applied ${applied} non-trivial drops across 500 trees`);
});
