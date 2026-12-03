// BH1Ed2Outline.mjs — AC-32 (outline): a selected mesh-less parent outlines its
// mesh descendants, at their own world poses, and nothing at the parent's pivot.
//
// Seeds a parent at (10,0,0) with two cube children at local (-2,0,0) and
// (3,0,0), plus an empty child at the parent's pivot, then selects the parent.
// The orange selection outline must cover both child cubes (counted in client
// pixels around each child's projected centre) and leave the pivot bare. A cube
// that has its own mesh keeps the old outline path (DW-2.2).
//
// Self-contained: imports only from ../lib/harness.mjs; no existing e2e file,
// harness, runner or package.json is changed.
// Contract: node e2e/checks/BH1Ed2Outline.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, check, runCheck, noErrors, SCENARIO_ENTRY,
} from "../lib/harness.mjs";

const FOLDER = "BH1Ed2Outline";

const at = (x, y, z) => ({ position: { x, y, z }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });

const meshComponents = () => [
    { type: "MeshFilter", fields: { sharedMesh: { $type: "PrimitiveMesh", kind: "Cube", args: [1] } } },
    { type: "MeshRenderer", fields: {} },
];

const childCube = (name, x) => ({
    name, active: true, transform: at(x, 0, 0), components: meshComponents(), children: [],
});

const SCENE = JSON.stringify({
    name: "BH1Ed2Outline",
    version: 1,
    roots: [
        {
            name: "OutlineParent",
            active: true,
            transform: at(10, 0, 0),
            components: [],
            children: [
                childCube("OutlineChildA", -2),
                childCube("OutlineChildB", 3),
                // Mesh-less and no children: objectScreenRect falls back to its
                // projected pivot, which is the parent's pivot too.
                { name: "OutlinePivot", active: true, transform: at(0, 0, 0), components: [], children: [] },
            ],
        },
        {
            name: "OutlineSelf",
            active: true,
            transform: at(0, 0, 0),
            components: meshComponents(),
            children: [],
        },
    ],
}, null, 2) + "\n";

await runCheck(async () => {
    const page = await newPage(FOLDER, { probe: true });
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "bh1-ed2-outline", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": SCENE,
    });
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 90000 });
    await page.waitForFunction(
        () => (document.querySelector("app-hierarchy")?.innerText ?? "").includes("OutlineChildB"),
        null, { timeout: 30000 },
    );
    await page.waitForTimeout(800);

    const row = name => page.locator("app-hierarchy li", { hasText: name }).first();
    const stats = (name, pad) => page.evaluate(([n, p]) => {
        const r = window.__wetsProbe.objectScreenRect(n);
        if (!r) return null;
        return window.__wetsProbe.pixelStats({
            left: r.left - p, top: r.top - p, right: r.right + p, bottom: r.bottom + p,
        });
    }, [name, pad]);

    check("both children project onto the canvas",
        !!(await page.evaluate(() => window.__wetsProbe.objectScreenRect("OutlineChildA")))
        && !!(await page.evaluate(() => window.__wetsProbe.objectScreenRect("OutlineChildB"))));

    // Frame the selection first: at x=10 the second child projects outside the
    // default viewport, and a pixel read there would be meaningless.
    await row("OutlineParent").click();
    await page.keyboard.press("f");
    await page.waitForTimeout(700);
    // The View tool hides the handles, so every orange pixel counted below is
    // the outline and not a gizmo.
    await page.keyboard.press("q");
    await page.waitForTimeout(500);

    const a = await stats("OutlineChildA", 20);
    const b = await stats("OutlineChildB", 20);
    const pivot = await stats("OutlinePivot", 6);
    check("DW-2.1 the first mesh descendant has a proxy at its world pose",
        !!a && a.orange >= 120, JSON.stringify(a));
    check("DW-2.1 the second mesh descendant has a proxy at its world pose",
        !!b && b.orange >= 120, JSON.stringify(b));
    check("nothing is outlined at the mesh-less parent's pivot",
        !!pivot && pivot.orange === 0, JSON.stringify(pivot));

    // ── DW-2.2: an object with its own mesh keeps the old outline path ──
    await row("OutlineSelf").click();
    await page.waitForTimeout(500);
    const self = await stats("OutlineSelf", 20);
    check("DW-2.2 a selected object with its own mesh is still outlined",
        !!self && self.orange >= 120, JSON.stringify(self));

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors", noErrors(page), page.logs.join(" | "));
});
