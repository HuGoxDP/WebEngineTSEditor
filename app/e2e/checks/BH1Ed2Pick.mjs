// BH1Ed2Pick.mjs — AC-32 (picking): a click and a rectangle ignore objects the
// Scene view does not draw.
//
// Seeds three coincident cubes at the origin so any ray through that pixel hits
// all three: `PickHidden` is inactive (active:false), `PickDisabled` has its
// MeshRenderer disabled after load, and `PickRear` is the only one drawing.
// A click must select `PickRear`; a rectangle over all three must select only it.
//
// Self-contained: imports only from ../lib/harness.mjs; no existing e2e file,
// harness, runner or package.json is changed.
// Contract: node e2e/checks/BH1Ed2Pick.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, check, runCheck, noErrors, SCENARIO_ENTRY,
} from "../lib/harness.mjs";

const FOLDER = "BH1Ed2Pick";

const cube = (name, active = true) => ({
    name,
    active,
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
});

const SCENE = JSON.stringify({
    name: "BH1Ed2Pick",
    version: 1,
    // Order matters: the ray hits them at the same distance, so the first is the
    // hidden one — exactly the object the pre-fix picker handed back.
    roots: [cube("PickHidden", false), cube("PickDisabled"), cube("PickRear")],
}, null, 2) + "\n";

const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

await runCheck(async () => {
    const page = await newPage(FOLDER, { probe: true });
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "bh1-ed2-pick", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": SCENE,
    });
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 90000 });
    await page.waitForFunction(
        () => (document.querySelector("app-hierarchy")?.innerText ?? "").includes("PickRear"),
        null, { timeout: 30000 },
    );
    await page.waitForTimeout(800);

    const selection = () => page.evaluate(() => window.__wetsProbe.selection());
    const rectOf = name => page.evaluate(n => window.__wetsProbe.objectScreenRect(n), name);

    // The disabled renderer case: the serializer does not persist `enabled`, so
    // the probe toggles the live component after the scene has loaded.
    const disabled = await page.evaluate(() =>
        window.__wetsProbe.setComponentEnabled("PickDisabled", "MeshRenderer", 0, false));
    check("the front cube's MeshRenderer is disabled", disabled === true, String(disabled));

    const target = await rectOf("PickRear");
    check("the three cubes project onto the canvas",
        !!target && target.right >= target.left && target.bottom >= target.top,
        JSON.stringify(target));
    const cx = (target.left + target.right) / 2;
    const cy = (target.top + target.bottom) / 2;
    const canvas = await page.locator("canvas[data-engine]").first().boundingBox();
    check("the Scene-view canvas has a box", !!canvas, JSON.stringify(canvas));

    // ── DW-1.1: a click at the front position selects the cube behind ──
    // The View tool hides the handles; under a gizmo the centre box would claim
    // the press instead of the picker (the same reason run.mjs presses Q first).
    await page.keyboard.press("q");
    await page.waitForTimeout(250);
    await page.mouse.click(cx, cy);
    await page.waitForTimeout(400);
    const clicked = await selection();
    check("DW-1.1 a click on a hidden object picks the one behind",
        same(clicked, ["PickRear"]), JSON.stringify(clicked));

    // ── DW-1.2: a rectangle over all three selects only the drawable one ──
    // Clear first, so the handles of the click's selection cannot claim the press.
    await page.mouse.click(canvas.x + 40, canvas.y + 40);
    await page.waitForTimeout(300);
    // The marquee needs a drag tool; the View tool pans instead.
    await page.keyboard.press("w");
    await page.waitForTimeout(200);
    await page.mouse.move(cx - 90, cy - 95);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) {
        await page.mouse.move(cx - 90 + (180 * i) / 8, cy - 95 + (190 * i) / 8, { steps: 2 });
        await page.waitForTimeout(30);
    }
    await page.mouse.up();
    await page.waitForTimeout(400);
    const marqueed = await selection();
    check("DW-1.2 a rectangle skips inactive and disabled renderers",
        same(marqueed, ["PickRear"]), JSON.stringify(marqueed));

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors", noErrors(page), page.logs.join(" | "));
});
