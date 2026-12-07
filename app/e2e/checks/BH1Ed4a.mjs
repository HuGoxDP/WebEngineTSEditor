// BH1Ed4a.mjs — AC-34 (1): a duplicate keeps the local pose under a transformed
// parent, and a root-level duplicate is unchanged.
//
// `duplicate()` used to re-parent the copy with `transform.parent = p`
// (== `setParent(p, true)`), which preserves the object's *world* pose — so under
// a moved/rotated/scaled parent the clone would not sit at the original's local
// position, rotation and scale. The fix uses `setParent(p, false)` so the clone
// lands exactly where the original does, in local space.
//
// Seeds:
//   Parent (pos x=10, rot Y 90°, scale 2)
//     └ Child  (local pos x=1)
//   RootObj (identity, a root-level object)
// then duplicates Child and RootObj and asserts the clones keep the originals'
// local pose under the same parent.
//
// Self-contained: imports only from ../lib/harness.mjs.
// Contract: node e2e/checks/BH1Ed4a.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, check, runCheck, noErrors, SCENARIO_ENTRY,
} from "../lib/harness.mjs";

const FOLDER = "BH1Ed4a";

// Y = 90° about Y: quaternion (0, sin45°, 0, cos45°).
const HALF45 = Math.SQRT1_2;
const PARENT_ROT = { x: 0, y: HALF45, z: 0, w: HALF45 };

const withPose = (name, position, rotation, scale, children = []) => ({
    name,
    active: true,
    transform: {
        position,
        rotation: rotation ?? { x: 0, y: 0, z: 0, w: 1 },
        scale: scale ?? { x: 1, y: 1, z: 1 },
    },
    components: [],
    children,
});

const SCENE = JSON.stringify({
    name: FOLDER,
    version: 1,
    roots: [
        withPose(
            "Parent",
            { x: 10, y: 0, z: 0 },
            PARENT_ROT,
            { x: 2, y: 2, z: 2 },
            [withPose("Child", { x: 1, y: 0, z: 0 })],
        ),
        withPose("RootObj", { x: 0, y: 0, z: 0 }),
    ],
}, null, 2) + "\n";

const near = (a, b, tol = 0.05) => Math.abs(a - b) < tol;
const sameVec3 = (a, b, tol = 0.05) =>
    near(a.x, b.x, tol) && near(a.y, b.y, tol) && near(a.z, b.z, tol);
const sameQuat = (a, b) =>
    near(a.x, b.x, 1e-3) && near(a.y, b.y, 1e-3) &&
    near(a.z, b.z, 1e-3) && near(a.w, b.w, 1e-3);

const sameLocalPose = (copy, orig, tol = 0.05) =>
    sameVec3(copy.localPosition, orig.localPosition, tol) &&
    sameQuat(copy.localRotation, orig.localRotation) &&
    sameVec3(copy.localScale, orig.localScale, tol);

await runCheck(async () => {
    const page = await newPage(FOLDER, { probe: true });
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "bh1-ed4-a", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": SCENE,
    });
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 90000 });
    await page.waitForFunction(
        () => ["Parent", "Child", "RootObj"].every(n =>
            (document.querySelector("app-hierarchy")?.innerText ?? "").includes(n)),
        null, { timeout: 30000 },
    );
    await page.waitForTimeout(700);

    const tf = name => page.evaluate(n => window.__wetsProbe?.transformOf(n) ?? null, name);
    const row = name => page.locator("app-hierarchy ul.tree > li", { hasText: name }).first();

    // Sanity: the parent really is non-identity (the case the old code got wrong).
    const parentBefore = await tf("Parent");
    check("the parent has a non-identity pose",
        parentBefore !== null &&
        sameVec3(parentBefore.localPosition, { x: 10, y: 0, z: 0 }) &&
        sameQuat(parentBefore.localRotation, PARENT_ROT) &&
        sameVec3(parentBefore.localScale, { x: 2, y: 2, z: 2 }),
        JSON.stringify(parentBefore));
    const childBefore = await tf("Child");
    check("the child sits at local x=1 under the parent",
        childBefore !== null && sameVec3(childBefore.localPosition, { x: 1, y: 0, z: 0 }),
        JSON.stringify(childBefore));

    // ── DW-1.1: duplicate the child under the transformed parent ──
    await row("Child").click();
    await page.waitForTimeout(300);
    await page.keyboard.press("Control+d");
    await page.waitForTimeout(600);

    const childCopy = await tf("Child (Clone)");
    check("the child clone exists", childCopy !== null, "Child (Clone) not found");
    if (childCopy && childBefore) {
        check("DW-1.1 the child clone keeps its local pose under the transformed parent",
            sameLocalPose(childCopy, childBefore),
            `clone ${JSON.stringify({ p: childCopy.localPosition, r: childCopy.localRotation, s: childCopy.localScale })} ` +
            `vs original ${JSON.stringify({ p: childBefore.localPosition, r: childBefore.localRotation, s: childBefore.localScale })}`);
    }

    // ── DW-1.2: a root-level duplicate is unchanged ──
    const rootBefore = await tf("RootObj");
    await row("RootObj").click();
    await page.waitForTimeout(300);
    await page.keyboard.press("Control+d");
    await page.waitForTimeout(600);
    const rootCopy = await tf("RootObj (Clone)");
    check("the root clone exists", rootCopy !== null, "RootObj (Clone) not found");
    if (rootCopy && rootBefore) {
        check("DW-1.2 the root-level clone keeps its local pose",
            sameLocalPose(rootCopy, rootBefore),
            `clone ${JSON.stringify(rootCopy.localPosition)} vs original ${JSON.stringify(rootBefore.localPosition)}`);
    }

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors", noErrors(page), page.logs.join(" | "));
});
