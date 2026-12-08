// Pure hierarchy drag-and-drop maths: from a pointer position to the final child order.
// No engine, no Angular and no tree-model import; the caller supplies the tree via DropAdapter.

export interface DropAdapter<T> {
    parent(n: T): T | null;
    children(parent: T | null): readonly T[];
}

export type DropZone = "above" | "into" | "below";

export interface DropTarget<T> {
    parent: T | null;
    index: number;
}

export function dropZone(offsetY: number, height: number): DropZone {
    if (offsetY < height * 0.25) return "above";
    if (offsetY > height * 0.75) return "below";
    return "into";
}

export function isSelfOrAncestor<T>(ancestor: T, node: T, a: DropAdapter<T>): boolean {
    let current: T | null = node;
    while (current !== null) {
        if (current === ancestor) return true;
        current = a.parent(current);
    }
    return false;
}

function contains<T>(list: readonly T[], value: T): boolean {
    return list.some((item) => item === value);
}

function indexIn<T>(list: readonly T[], value: T): number {
    for (let i = 0; i < list.length; i++) {
        if (list[i] === value) return i;
    }
    return -1;
}

function sameOrder<T>(x: readonly T[], y: readonly T[]): boolean {
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) {
        if (x[i] !== y[i]) return false;
    }
    return true;
}

// Keeps the input order; drops duplicates and every node that has an ancestor elsewhere in the list.
export function topLevel<T>(nodes: readonly T[], a: DropAdapter<T>): T[] {
    const result: T[] = [];
    for (const node of nodes) {
        if (contains(result, node)) continue;
        let ancestor = a.parent(node);
        let hasAncestorInList = false;
        while (ancestor !== null) {
            if (contains(nodes, ancestor)) {
                hasAncestorInList = true;
                break;
            }
            ancestor = a.parent(ancestor);
        }
        if (!hasAncestorInList) result.push(node);
    }
    return result;
}

// The same nodes as topLevel, walked depth-first from the scene roots.
export function inTreeOrder<T>(nodes: readonly T[], a: DropAdapter<T>): T[] {
    const kept = topLevel(nodes, a);
    const ordered: T[] = [];
    const visit = (list: readonly T[]): void => {
        for (const node of list) {
            if (contains(kept, node)) ordered.push(node);
            visit(a.children(node));
        }
    };
    visit(a.children(null));
    return ordered;
}

// Where a drop would land; null when it is invalid (empty drag, or the parent is inside the drag).
export function resolveDrop<T>(
    dragged: readonly T[],
    target: T | null,
    zone: DropZone,
    expanded: boolean,
    a: DropAdapter<T>,
): DropTarget<T> | null {
    if (dragged.length === 0) return null;

    let drop: DropTarget<T>;
    if (target === null) {
        drop = { parent: null, index: a.children(null).length };
    } else if (zone === "into") {
        drop = { parent: target, index: a.children(target).length };
    } else if (zone === "above") {
        const parent = a.parent(target);
        drop = { parent, index: indexIn(a.children(parent), target) };
    } else {
        const children = a.children(target);
        if (expanded && children.length > 0) {
            drop = { parent: target, index: 0 };
        } else {
            const parent = a.parent(target);
            drop = { parent, index: indexIn(a.children(parent), target) + 1 };
        }
    }

    if (drop.parent !== null) {
        for (const node of dragged) {
            if (isSelfOrAncestor(node, drop.parent, a)) return null;
        }
    }
    return drop;
}

// The new child list of drop.parent after inserting dragged, or null when nothing would change.
export function finalOrder<T>(
    dragged: readonly T[],
    drop: DropTarget<T>,
    a: DropAdapter<T>,
): T[] | null {
    const current = a.children(drop.parent);
    const remaining = current.filter((node) => !contains(dragged, node));

    let insert = drop.index;
    const before = Math.min(drop.index, current.length);
    for (let i = 0; i < before; i++) {
        if (contains(dragged, current[i])) insert -= 1;
    }
    if (insert < 0) insert = 0;
    if (insert > remaining.length) insert = remaining.length;

    const result = [
        ...remaining.slice(0, insert),
        ...dragged,
        ...remaining.slice(insert),
    ];

    if (sameOrder(result, current)) return null;
    return result;
}
