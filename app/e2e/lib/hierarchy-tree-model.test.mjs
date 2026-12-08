// hierarchy-tree-model.test.mjs — pure hierarchy tree model (rows, query, movement, icons).
// Run with: cd app && node --test e2e/lib/hierarchy-tree-model.test.mjs

import test from "node:test";
import assert from "node:assert/strict";

import {
    parseQuery,
    isEmptyQuery,
    flatten,
    rangeOf,
    navigate,
    iconFor,
} from "../../src/app/hierarchy/tree-model.ts";

// Plain objects as nodes: { name, types, kids }.
function node(name, types = [], kids = []) {
    return { name, types, kids };
}

function adapter() {
    return {
        name: (n) => n.name,
        children: (n) => n.kids,
        types: (n) => n.types,
    };
}

function collapsedIn(...nodes) {
    const set = new Set(nodes);
    return (n) => set.has(n);
}

// a -> b -> d ; a -> c
function smallTree() {
    const d = node("D", [], []);
    const b = node("B", [], [d]);
    const c = node("C", [], []);
    const a = node("A", [], [b, c]);
    return { a, b, c, d };
}

// ── DW-1.1: flatten without a query ──────────────────────────────────────────
test("DW-1.1: flatten gives depth-first rows with correct depths", () => {
    const { a, b, c, d } = smallTree();
    const rows = flatten([a], adapter(), () => false, { names: [], types: [] });
    assert.deepEqual(
        rows.map((r) => [r.node.name, r.depth, r.hasChildren, r.collapsed]),
        [
            ["A", 0, true, false],
            ["B", 1, true, false],
            ["D", 2, false, false],
            ["C", 1, false, false],
        ],
    );
});

test("DW-1.1: a collapsed grandparent hides two levels", () => {
    const { a } = smallTree();
    // A is the grandparent of D: collapsing A hides B (level 1) and D (level 2).
    const rows = flatten([a], adapter(), collapsedIn(a), { names: [], types: [] });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].node.name, "A");
    assert.equal(rows[0].collapsed, true);
});

test("DW-1.1: a 'collapsed' leaf has collapsed: false", () => {
    const { a, d } = smallTree();
    // d is a leaf; the predicate reports it collapsed, but a leaf cannot be collapsed.
    const rows = flatten([a], adapter(), collapsedIn(d), { names: [], types: [] });
    const leaf = rows.find((r) => r.node === d);
    assert.ok(leaf);
    assert.equal(leaf.hasChildren, false);
    assert.equal(leaf.collapsed, false);
});

// ── DW-1.2: flatten with a query ─────────────────────────────────────────────
function queryTree() {
    const cubeLight = node("Cube A", ["Light"]);
    const cubePlain = node("Cube B", ["Transform"]);
    const sphereLight = node("Sphere", ["Light"]);
    const group = node("Group", [], [cubeLight, cubePlain, sphereLight]);
    return { cubeLight, cubePlain, sphereLight, group };
}

test("DW-1.2: 'cube t:light' returns only nodes satisfying both", () => {
    const { cubeLight, group } = queryTree();
    const rows = flatten([group], adapter(), () => false, parseQuery("cube t:light"));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].node, cubeLight);
});

test("DW-1.2: 'T:LIGHT' equals 't:light'", () => {
    assert.deepEqual(parseQuery("T:LIGHT"), parseQuery("t:light"));
});

test("DW-1.2: a match inside a collapsed parent is returned", () => {
    const { cubeLight, group } = queryTree();
    // Query mode ignores collapse: the group is collapsed, cubeLight is still found.
    const rows = flatten([group], adapter(), collapsedIn(group), parseQuery("t:light"));
    assert.equal(rows.length, 2); // cubeLight + sphereLight both carry a light
    assert.ok(rows.some((r) => r.node === cubeLight));
    // Query rows are flat, childless and not collapsed.
    for (const row of rows) {
        assert.equal(row.depth, 0);
        assert.equal(row.hasChildren, false);
        assert.equal(row.collapsed, false);
    }
});

test("DW-1.2: 't:' alone is an empty query", () => {
    assert.deepEqual(parseQuery("t:"), { names: [], types: [] });
    assert.equal(isEmptyQuery(parseQuery("t:")), true);
});

// ── DW-1.3: navigate ────────────────────────────────────────────────────────
function navRows(tree, isCollapsed = () => false) {
    return flatten([tree.a], adapter(), isCollapsed, { names: [], types: [] });
}

test("DW-1.3: null current selects first/last depending on key", () => {
    const tree = smallTree();
    const { a, b, c, d } = tree;
    const rows = navRows(tree);
    assert.deepEqual(navigate(rows, null, "ArrowDown"), { kind: "select", node: a });
    assert.deepEqual(navigate(rows, null, "ArrowUp"), { kind: "select", node: c });
    assert.deepEqual(navigate(rows, null, "Home"), { kind: "select", node: a });
    assert.deepEqual(navigate(rows, null, "End"), { kind: "select", node: c });
    assert.deepEqual(navigate(rows, null, "ArrowLeft"), { kind: "none" });
    assert.deepEqual(navigate(rows, null, "ArrowRight"), { kind: "none" });
    assert.ok(b && d);
});

test("DW-1.3: Up/Down move and stop at the ends", () => {
    const tree = smallTree();
    const { a, b, c, d } = tree;
    const rows = navRows(tree);
    assert.deepEqual(navigate(rows, a, "ArrowDown"), { kind: "select", node: b });
    assert.deepEqual(navigate(rows, b, "ArrowDown"), { kind: "select", node: d });
    assert.deepEqual(navigate(rows, d, "ArrowDown"), { kind: "select", node: c });
    assert.deepEqual(navigate(rows, b, "ArrowUp"), { kind: "select", node: a });
    assert.deepEqual(navigate(rows, a, "ArrowUp"), { kind: "none" });
    assert.deepEqual(navigate(rows, c, "ArrowDown"), { kind: "none" });
});

test("DW-1.3: Home/End select first/last", () => {
    const tree = smallTree();
    const { a, b, c } = tree;
    const rows = navRows(tree);
    assert.deepEqual(navigate(rows, b, "Home"), { kind: "select", node: a });
    assert.deepEqual(navigate(rows, b, "End"), { kind: "select", node: c });
});

test("DW-1.3: Left collapses an expanded node, else selects the parent", () => {
    const tree = smallTree();
    const { a, b, d, c } = tree;
    const rows = navRows(tree);
    assert.deepEqual(navigate(rows, a, "ArrowLeft"), { kind: "collapse", node: a });
    assert.deepEqual(navigate(rows, b, "ArrowLeft"), { kind: "collapse", node: b });
    assert.deepEqual(navigate(rows, d, "ArrowLeft"), { kind: "select", node: b });
    assert.deepEqual(navigate(rows, c, "ArrowLeft"), { kind: "select", node: a });
});

test("DW-1.3: Left on a collapsed first row is none", () => {
    const tree = smallTree();
    const rows = navRows(tree, collapsedIn(tree.a));
    assert.deepEqual(navigate(rows, tree.a, "ArrowLeft"), { kind: "none" });
});

test("DW-1.3: Right expands a collapsed node, else selects the next row", () => {
    const tree = smallTree();
    const { a, b, c, d } = tree;
    const expanded = navRows(tree);
    assert.deepEqual(navigate(expanded, b, "ArrowRight"), { kind: "select", node: d });
    assert.deepEqual(navigate(expanded, d, "ArrowRight"), { kind: "none" });
    assert.deepEqual(navigate(expanded, c, "ArrowRight"), { kind: "none" });
    const collapsed = navRows(tree, collapsedIn(a));
    assert.deepEqual(navigate(collapsed, a, "ArrowRight"), { kind: "expand", node: a });
});

test("DW-1.3: the empty list answers none for every key", () => {
    const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"];
    for (const key of keys) {
        assert.deepEqual(navigate([], null, key), { kind: "none" });
    }
});

// ── DW-1.4: rangeOf and iconFor ─────────────────────────────────────────────
test("DW-1.4: rangeOf forwards and backwards, inclusive and in row order", () => {
    const tree = smallTree();
    const { a, b, d } = tree;
    const rows = navRows(tree);
    assert.deepEqual(rangeOf(rows, a, d), [a, b, d]);
    assert.deepEqual(rangeOf(rows, d, a), [a, b, d]);
});

test("DW-1.4: rangeOf with a null or missing anchor yields the target", () => {
    const tree = smallTree();
    const { d } = tree;
    const rows = navRows(tree);
    assert.deepEqual(rangeOf(rows, null, d), [d]);
    assert.deepEqual(rangeOf(rows, node("ghost"), d), [d]);
});

test("DW-1.4: iconFor for every line of the list", () => {
    assert.equal(iconFor(["Camera"], false), "camera");
    assert.equal(iconFor(["DirectionalLight"], false), "light");
    assert.equal(iconFor(["AudioSource"], false), "audio-fx");
    assert.equal(iconFor(["AudioListener"], false), "audio-fx");
    for (const t of ["Canvas", "UIImage", "UIText", "Button", "RectTransform"]) {
        assert.equal(iconFor([t], false), "rect");
    }
    for (const t of ["MeshRenderer", "MeshFilter", "SkinnedMeshRenderer", "InstancedMeshRenderer"]) {
        assert.equal(iconFor([t], false), "mesh");
    }
    assert.equal(iconFor([], true), "folder");
    assert.equal(iconFor([], false), "gameobject");
});

test("DW-1.4: iconFor mixed components respects the fixed order", () => {
    // Camera beats mesh; the light rule beats mesh; the audio rule beats rect.
    assert.equal(iconFor(["MeshRenderer", "Camera"], false), "camera");
    assert.equal(iconFor(["MeshRenderer", "DirectionalLight"], false), "light");
    assert.equal(iconFor(["RectTransform", "AudioSource"], false), "audio-fx");
});

// ── DW-1.5: dirty cases ────────────────────────────────────────────────────
test("DW-1.5: a chain 20000 deep does not throw", () => {
    let root = node("n0");
    let current = root;
    for (let i = 1; i < 20000; i++) {
        const child = node("n" + i);
        current.kids = [child];
        current = child;
    }
    const rows = flatten([root], adapter(), () => false, { names: [], types: [] });
    assert.equal(rows.length, 20000);
    assert.equal(rows[rows.length - 1].depth, 19999);
});

test("DW-1.5: the query 't:' behaves as empty", () => {
    const { a } = smallTree();
    const empty = flatten([a], adapter(), () => false, { names: [], types: [] });
    const tColon = flatten([a], adapter(), () => false, parseQuery("t:"));
    assert.equal(tColon.length, empty.length);
    assert.deepEqual(tColon.map((r) => r.node), empty.map((r) => r.node));
});

// ── parseQuery whitespace details ──────────────────────────────────────────
test("parseQuery: double spaces are ignored, names and types split correctly", () => {
    assert.deepEqual(parseQuery("cube   t:light"), { names: ["cube"], types: ["light"] });
    assert.deepEqual(parseQuery("  "), { names: [], types: [] });
});
