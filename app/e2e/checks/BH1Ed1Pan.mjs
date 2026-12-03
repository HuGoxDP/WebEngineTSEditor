// BH1Ed1Pan.mjs — AC-31 (pan): the content moves WITH the cursor on both axes.
//
// Seeds a scene with one cube at the engine origin (the initial camera pivot),
// then:
//   1. MMB-drag 100 px right and 50 px down on the canvas. The cube's projected
//      screen centre must move right and down by the same order — the camera
//      moves opposite the drag, so the content follows the hand.
//   2. Press Q (View tool) and LMB-drag 60 px right and 40 px up. The same path
//      must move the content right and up.
//
// Self-contained: imports only from ../lib/harness.mjs.
// Contract: node e2e/checks/BH1Ed1Pan.mjs <editor-url> — exit 0 iff green.

import {
    newPage, seed, check, noErrors, runCheck,
    SCENARIO_ENTRY, sceneWith,
} from "../lib/harness.mjs";

const FOLDER = "BH1Ed1Pan";

await runCheck(async () => {
    const page = await newPage(FOLDER, { probe: true });
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "bh1-ed1-pan", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": sceneWith("Cube"),
    });
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);

    const canvas = await page.locator("canvas").first().boundingBox();
    check("the canvas is on screen", !!canvas && canvas.width > 100 && canvas.height > 100,
        JSON.stringify(canvas));
    if (!canvas) return;

    /** The cube's projected screen centre. */
    const cubeCentre = async () => {
        const r = await page.evaluate(() => window.__wetsProbe?.objectScreenRect("Cube") ?? null);
        return r ? { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 } : null;
    };

    /**
     * One press-drag-release in `button`. Returns nothing; the page settles.
     * The moves overshoot then land back on the end point, the way a hand does.
     */
    const drag = async (from, dx, dy, button = "left") => {
        await page.mouse.move(from.x, from.y, { steps: 3 });
        await page.mouse.down({ button });
        for (let i = 1; i <= 8; i++) {
            await page.mouse.move(from.x + dx * i / 8, from.y + dy * i / 8, { steps: 2 });
            await page.waitForTimeout(30);
        }
        await page.mouse.up({ button });
        await page.waitForTimeout(350);
    };

    // ── 1. middle-button pan: right + down follows the cursor ──
    const from = { x: canvas.x + canvas.width * 0.5, y: canvas.y + canvas.height * 0.5 };
    const before = await cubeCentre();
    check("the cube's screen centre is readable", !!before, JSON.stringify(before));
    if (!before) return;

    const pivotBefore = await page.evaluate(() => window.__wetsProbe.pivot());
    await drag(from, 100, 50, "middle");
    const pivotAfter = await page.evaluate(() => window.__wetsProbe.pivot());
    const after = await cubeCentre();
    check("the cube's screen centre is readable after the pan", !!after, JSON.stringify(after));
    if (!after) return;

    const movedX = after.x - before.x;
    const movedY = after.y - before.y;
    check("the pivot moves opposite the drag (camera rides with it)",
        pivotAfter.x < pivotBefore.x - 0.05 && pivotAfter.y > pivotBefore.y + 0.05,
        `${JSON.stringify(pivotBefore)} -> ${JSON.stringify(pivotAfter)}`);
    check("content moves right with a rightward drag", movedX > 20 && Math.abs(movedX - 100) <= 25,
        `moved ${movedX.toFixed(1)} px of 100`);
    check("content moves down with a downward drag", movedY > 10 && Math.abs(movedY - 50) <= 25,
        `moved ${movedY.toFixed(1)} px of 50`);

    // ── 2. View tool: the left button takes the same path ──
    await page.keyboard.press("q");
    await page.waitForTimeout(350);
    // Off the cube, so the press is unambiguously the hand and not a pick.
    const qFrom = { x: canvas.x + canvas.width * 0.3, y: canvas.y + canvas.height * 0.75 };
    const qBefore = await cubeCentre();
    check("the cube's screen centre is readable before the View-tool pan", !!qBefore, JSON.stringify(qBefore));
    if (!qBefore) return;

    await drag(qFrom, 60, -40, "left");
    const qAfter = await cubeCentre();
    check("the cube's screen centre is readable after the View-tool pan", !!qAfter, JSON.stringify(qAfter));
    if (!qAfter) return;

    const qMovedX = qAfter.x - qBefore.x;
    const qMovedY = qAfter.y - qBefore.y;
    check("the View tool moves content right with a rightward drag",
        qMovedX > 15 && Math.abs(qMovedX - 60) <= 25, `moved ${qMovedX.toFixed(1)} px of 60`);
    check("the View tool moves content up with an upward drag",
        qMovedY < -10 && Math.abs(qMovedY + 40) <= 25, `moved ${qMovedY.toFixed(1)} px of -40`);

    check("no page errors", noErrors(page), page.logs.join(" | "));
});
