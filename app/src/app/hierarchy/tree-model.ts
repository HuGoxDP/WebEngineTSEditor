// Pure hierarchy tree model: rows from a tree, a collapse predicate and a query;
// movement through rows. No engine and no Angular import; the caller supplies the
// tree via TreeAdapter.

export interface TreeAdapter<T> {
    name(n: T): string;
    children(n: T): readonly T[];
    types(n: T): readonly string[];
}

export interface TreeRow<T> {
    node: T;
    depth: number;
    hasChildren: boolean;
    collapsed: boolean;
}

export interface TreeQuery {
    names: string[];
    types: string[];
}

// Split on white space, lower-case; a token starting with "t:" is a type (without
// the prefix, empty ones dropped), everything else is a name.
export function parseQuery(text: string): TreeQuery {
    const names: string[] = [];
    const types: string[] = [];
    for (const token of text.toLowerCase().split(/\s+/)) {
        if (token === "") continue;
        if (token.startsWith("t:")) {
            const type = token.slice(2);
            if (type !== "") types.push(type);
        } else {
            names.push(token);
        }
    }
    return { names, types };
}

export function isEmptyQuery(q: TreeQuery): boolean {
    return q.names.length === 0 && q.types.length === 0;
}

function matchesQuery<T>(node: T, a: TreeAdapter<T>, query: TreeQuery): boolean {
    const name = a.name(node).toLowerCase();
    for (const wanted of query.names) {
        if (!name.includes(wanted)) return false;
    }
    const types = a.types(node).map((t) => t.toLowerCase());
    for (const wanted of query.types) {
        if (!types.some((t) => t.includes(wanted))) return false;
    }
    return true;
}

// Empty query: depth-first rows; children of a collapsed node are left out. A row's
// `collapsed` is true only when the node actually has children.
// Other query: every matching node, flat (depth 0, no children, not collapsed); the
// collapse predicate is ignored. Both walks use an explicit stack, so a very deep
// tree cannot overflow the call stack.
export function flatten<T>(
    roots: readonly T[],
    a: TreeAdapter<T>,
    isCollapsed: (n: T) => boolean,
    query: TreeQuery,
): TreeRow<T>[] {
    const rows: TreeRow<T>[] = [];
    if (isEmptyQuery(query)) {
        const stack: { node: T; depth: number }[] = [];
        for (let i = roots.length - 1; i >= 0; i--) {
            stack.push({ node: roots[i], depth: 0 });
        }
        while (stack.length > 0) {
            const entry = stack.pop()!;
            const children = a.children(entry.node);
            const hasChildren = children.length > 0;
            const collapsed = hasChildren && isCollapsed(entry.node);
            rows.push({ node: entry.node, depth: entry.depth, hasChildren, collapsed });
            if (!collapsed) {
                for (let i = children.length - 1; i >= 0; i--) {
                    stack.push({ node: children[i], depth: entry.depth + 1 });
                }
            }
        }
        return rows;
    }
    const stack: T[] = [];
    for (let i = roots.length - 1; i >= 0; i--) {
        stack.push(roots[i]);
    }
    while (stack.length > 0) {
        const node = stack.pop()!;
        if (matchesQuery(node, a, query)) {
            rows.push({ node, depth: 0, hasChildren: false, collapsed: false });
        }
        const children = a.children(node);
        for (let i = children.length - 1; i >= 0; i--) {
            stack.push(children[i]);
        }
    }
    return rows;
}

function indexOfNode<T>(rows: readonly TreeRow<T>[], node: T): number {
    for (let i = 0; i < rows.length; i++) {
        if (rows[i].node === node) return i;
    }
    return -1;
}

// The nodes between anchor and target inclusive, in row order. A null anchor or one
// that is not among the rows yields just the target.
export function rangeOf<T>(
    rows: readonly TreeRow<T>[],
    anchor: T | null,
    target: T,
): T[] {
    const targetIndex = indexOfNode(rows, target);
    if (targetIndex === -1 || anchor === null) return [target];
    const anchorIndex = indexOfNode(rows, anchor);
    if (anchorIndex === -1) return [target];
    const from = Math.min(anchorIndex, targetIndex);
    const to = Math.max(anchorIndex, targetIndex);
    const result: T[] = [];
    for (let i = from; i <= to; i++) {
        result.push(rows[i].node);
    }
    return result;
}

export type NavKey =
    | "ArrowUp"
    | "ArrowDown"
    | "ArrowLeft"
    | "ArrowRight"
    | "Home"
    | "End";

export type NavResult<T> =
    | { kind: "select" | "expand" | "collapse"; node: T }
    | { kind: "none" };

export function navigate<T>(
    rows: readonly TreeRow<T>[],
    current: T | null,
    key: NavKey,
): NavResult<T> {
    const count = rows.length;
    const index = current === null ? -1 : indexOfNode(rows, current);

    if (index === -1) {
        // No current row: Down/Home select the first, Up/End the last, Left/Right none.
        if (count === 0) return { kind: "none" };
        if (key === "ArrowDown" || key === "Home") {
            return { kind: "select", node: rows[0].node };
        }
        if (key === "ArrowUp" || key === "End") {
            return { kind: "select", node: rows[count - 1].node };
        }
        return { kind: "none" };
    }

    const row = rows[index];
    switch (key) {
        case "ArrowDown":
            if (index + 1 >= count) return { kind: "none" };
            return { kind: "select", node: rows[index + 1].node };
        case "ArrowUp":
            if (index - 1 < 0) return { kind: "none" };
            return { kind: "select", node: rows[index - 1].node };
        case "Home":
            return { kind: "select", node: rows[0].node };
        case "End":
            return { kind: "select", node: rows[count - 1].node };
        case "ArrowLeft": {
            if (row.hasChildren && !row.collapsed) {
                return { kind: "collapse", node: row.node };
            }
            for (let i = index - 1; i >= 0; i--) {
                if (rows[i].depth < row.depth) {
                    return { kind: "select", node: rows[i].node };
                }
            }
            return { kind: "none" };
        }
        case "ArrowRight": {
            if (row.collapsed) return { kind: "expand", node: row.node };
            if (row.hasChildren) {
                if (index + 1 >= count) return { kind: "none" };
                return { kind: "select", node: rows[index + 1].node };
            }
            return { kind: "none" };
        }
        default:
            return { kind: "none" };
    }
}

const RECT_TYPES = ["Canvas", "UIImage", "UIText", "Button", "RectTransform"];
const MESH_TYPES = [
    "MeshRenderer",
    "MeshFilter",
    "SkinnedMeshRenderer",
    "InstancedMeshRenderer",
];

// First match in this fixed order decides, not the component order.
export function iconFor(types: readonly string[], hasChildren: boolean): string {
    if (types.includes("Camera")) return "camera";
    if (types.some((t) => t.endsWith("Light"))) return "light";
    if (types.includes("AudioSource") || types.includes("AudioListener")) {
        return "audio-fx";
    }
    if (RECT_TYPES.some((t) => types.includes(t))) return "rect";
    if (MESH_TYPES.some((t) => types.includes(t))) return "mesh";
    return hasChildren ? "folder" : "gameobject";
}
