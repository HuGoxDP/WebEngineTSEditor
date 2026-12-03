// BH1Ed2Euler.mjs — AC-32 (inspector): a typed Euler angle reads back as typed
// while the edit continues, and falls back to the canonical value once the
// rotation is changed outside the fields.
//
// Seeds one cube, selects it, types Y=270 (whose quaternion canonicalises to
// -90), then X=100 and Z=45: each readback must keep the typed axes. An Undo
// then restores the rotation outside `onRot`; re-selecting must show the
// canonical Euler of the object's actual localRotation, not the stale draft.
//
// Self-contained: imports only from ../lib/harness.mjs; no existing e2e file,
// harness, runner or package.json is changed.
// Contract: node e2e/checks/BH1Ed2Euler.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, check, runCheck, noErrors, SCENARIO_ENTRY,
} from "../lib/harness.mjs";

const FOLDER = "BH1Ed2Euler";

const SCENE = JSON.stringify({
    name: "BH1Ed2Euler",
    version: 1,
    roots: [{
        name: "EulerCube",
        active: true,
        transform: {
            position: { x: 0, y: 0, z: 0 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
            scale: { x: 1, y: 1, z: 1 },
        },
        components: [
            { type: "MeshFilter", fields: { sharedMesh: { $type: "PrimitiveMesh", kind: "Cube", args: [1] } } },
            { type: "MeshRenderer", fields: {} },
        ],
        children: [],
    }],
}, null, 2) + "\n";

/** The inspector's YXZ radians→degrees, mirrored so the check reads the same number. */
function quatToEulerDeg(q) {
    const sinP = 2 * (q.w * q.x - q.y * q.z);
    const cp = Math.min(Math.max(sinP, -1), 1);
    const ex = Math.asin(cp);
    let ey, ez;
    if (Math.abs(sinP) < 0.99999) {
        ey = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y));
        ez = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.x * q.x + q.z * q.z));
    } else {
        ey = Math.atan2(-2 * (q.x * q.z - q.w * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
        ez = 0;
    }
    const k = 180 / Math.PI;
    return { x: +(ex * k).toFixed(3), y: +(ey * k).toFixed(3), z: +(ez * k).toFixed(3) };
}

const near = (a, b, tol = 0.02) => Math.abs(a - b) < tol;

await runCheck(async () => {
    const page = await newPage(FOLDER, { probe: true });
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "bh1-ed2-euler", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": SCENE,
    });
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 90000 });
    await page.waitForFunction(
        () => (document.querySelector("app-hierarchy")?.innerText ?? "").includes("EulerCube"),
        null, { timeout: 30000 },
    );
    await page.waitForTimeout(700);

    const row = name => page.locator("app-hierarchy ul.tree > li", { hasText: name }).first();
    const inputs = page.locator(".insp-body .field", { hasText: "Rotation" }).locator("input.in.num");
    const values = async () => ({
        x: Number(await inputs.nth(0).inputValue()),
        y: Number(await inputs.nth(1).inputValue()),
        z: Number(await inputs.nth(2).inputValue()),
    });
    const rotation = () => page.evaluate(() => window.__wetsProbe.transformOf("EulerCube").localRotation);
    const menu = async (bar, item) => {
        await page.locator(".menubar-item", { hasText: bar }).click();
        await page.locator(".ctx-item", { hasText: item }).click();
    };

    await row("EulerCube").click();
    await page.waitForTimeout(400);
    check("the inspector shows three rotation fields", (await inputs.count()) === 3, String(await inputs.count()));

    // ── DW-4.1: Y=270 reads back as 270, not its canonical -90 ──
    await inputs.nth(1).fill("270");
    await page.waitForTimeout(300);
    let v = await values();
    check("DW-4.1 typing Y=270 reads back 270", v.y === 270, JSON.stringify(v));

    // ── DW-4.2: a single-axis edit leaves the other typed axes as typed ──
    await inputs.nth(0).fill("100");
    await page.waitForTimeout(300);
    v = await values();
    check("DW-4.2 X=100 leaves the typed Y=270", v.y === 270, JSON.stringify(v));
    check("DW-4.2 the untouched Z stays 0", v.z === 0, JSON.stringify(v));

    await inputs.nth(2).fill("45");
    await page.waitForTimeout(300);
    v = await values();
    check("DW-4.2 Z=45 keeps X=100 and Y=270", v.x === 100 && v.y === 270 && v.z === 45,
        JSON.stringify(v));

    // ── DW-4.3: an outside change shows the canonical value ──
    const before = await rotation();
    await menu("Edit", "Undo");
    await page.waitForTimeout(500);
    const after = await rotation();
    check("undo changed the object's rotation outside the fields",
        before.x !== after.x || before.y !== after.y || before.z !== after.z || before.w !== after.w,
        JSON.stringify([before, after]));

    await row("EulerCube").click();
    await page.waitForTimeout(500);
    const expected = quatToEulerDeg(after);
    v = await values();
    check("DW-4.3 after an outside change the fields show the canonical Euler",
        near(v.x, expected.x) && near(v.y, expected.y) && near(v.z, expected.z),
        `fields ${JSON.stringify(v)} vs canonical ${JSON.stringify(expected)}`);

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors", noErrors(page), page.logs.join(" | "));
});
