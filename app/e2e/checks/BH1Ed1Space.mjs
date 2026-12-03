// BH1Ed1Space.mjs — AC-31 (rotate): the engine↔three quaternion conjugation.
//
// Pure node, run from the repo root as `node app/e2e/checks/BH1Ed1Space.mjs`
// (phase 1's check; no page needed):
//   1. the same repro as `.claude-shared/code-foundations/BH1/repros/.../r1-0.mjs`
//      — a (1,1,−1) root group's three-space up vector, drawn for X/Y/Z at
//      30 degrees, must equal the handle's up under `engineQuatToThree`;
//   2. the text of `src/app/scene-view/space.ts` carries the fixed conjugation
//      in BOTH helpers: `(−q.x, −q.y, q.z, q.w)` on the way to three and back
//      (it is its own inverse).
// Exit 0 iff every check passed.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

let failed = 0;
const check = (name, ok, detail = "") => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${detail}`}`);
    if (!ok) failed++;
};

// ── 1. the drawn-vs-handle up repro (D-6's mirror math) ──
const THREE = await import(pathToFileURL(path.join(here, "..", "..", "node_modules", "three", "build", "three.module.js")).href);

const engineQuatToThree = q => new THREE.Quaternion(-q.x, -q.y, q.z, q.w);
const root = new THREE.Group();
root.scale.set(1, 1, -1);
root.updateMatrixWorld(true);

for (const [name, axis] of [["X", [1, 0, 0]], ["Y", [0, 1, 0]], ["Z", [0, 0, 1]]]) {
    const e = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis), 30 * Math.PI / 180);
    const child = new THREE.Object3D();
    child.quaternion.copy(e);
    root.add(child);
    root.updateMatrixWorld(true);
    const drawnUp = new THREE.Vector3(0, 1, 0).transformDirection(child.matrixWorld);
    const handleUp = new THREE.Vector3(0, 1, 0).applyQuaternion(engineQuatToThree({ x: e.x, y: e.y, z: e.z, w: e.w }));
    check(`up under a (1,1,-1) root, ${name} 30°`, drawnUp.distanceTo(handleUp) < 1e-6,
        `drawn ${drawnUp.toArray().map(v => +v.toFixed(4))} vs handle ${handleUp.toArray().map(v => +v.toFixed(4))}`);
    root.remove(child);
}

// ── 2. the text of space.ts: both helpers are (−x, −y, z, w) ──
const spaceSrc = fs.readFileSync(path.join(here, "..", "..", "src", "app", "scene-view", "space.ts"), "utf8");
check("engineQuatToThree returns (−q.x, −q.y, q.z, q.w)",
    spaceSrc.includes("new THREE.Quaternion(-q.x, -q.y, q.z, q.w)"));
check("threeQuatToEngine returns { x: -q.x, y: -q.y, z: q.z, w: q.w }",
    /return\s*\{\s*x:\s*-q\.x,\s*y:\s*-q\.y,\s*z:\s*q\.z,\s*w:\s*q\.w\s*\}/.test(spaceSrc));
// The old (conjugate-flipped) form must be gone from both helpers.
check("the old (q.x, −q.y, −q.z, q.w) form is not in space.ts",
    !spaceSrc.includes("q.x, -q.y, -q.z, q.w"));

process.exit(failed === 0 ? 0 : 1);
