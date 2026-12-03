// BH1Ed1DragBack.mjs — AC-31: a drag released back at the start pose is not
// an edit (no undo entry, no dirty mark), and a drag that really moves is one
// undo entry.
//
// Walks the editor as a user: seed an empty project, create one Cube through
// the GameObject menu (so the undo stack has its create), save, then:
//   1. Ctrl-drag the rotate Y ring out to a snapped 15° and release — one undo
//      entry writes the turn; a single Ctrl+Z returns to the start rotation.
//   2. Ctrl-drag the same ring out and back to the press pixel in one gesture —
//      rotation equals the start, the document stays Saved, and the next
//      Ctrl+Z undoes the create (proof no transform entry was pushed).
//   3. The same two moves for the scale branch (X box with the Ctrl snap).
//
// Self-contained: imports only from ../lib/harness.mjs.
// Contract: node e2e/checks/BH1Ed1DragBack.mjs <editor-url> — exit 0 iff green.

import {
    newPage, seed, check, noErrors, runCheck,
    SCENARIO_ENTRY,
} from "../lib/harness.mjs";

const FOLDER = "BH1Ed1DragBack";
const EMPTY_SCENE = JSON.stringify({ name: "Main", version: 1, roots: [] });

await runCheck(async () => {
    const page = await newPage(FOLDER, { probe: true });
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "bh1-ed1-dragback", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": EMPTY_SCENE,
    });
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 30000 });
    await page.waitForTimeout(600);

    const tf = name => page.evaluate(n => window.__wetsProbe?.transformOf(n) ?? null, name);
    const hover = () => page.evaluate(() => window.__wetsProbe?.hoverAxis() ?? null);
    const tip = (axis, t = 0.85) => page.evaluate(([a, tt]) => window.__wetsProbe?.handlePoint(a, tt) ?? null, [axis, t]);
    const status = async () => (await page.locator(".statusbar .accent").first().innerText()).trim();
    const dot = () => page.locator(".project-tag .dot.unsaved").count();
    const names = () => page.locator("app-hierarchy li").evaluateAll(els => els.map(e => e.textContent.trim()));
    const near = (v, e, tol = 1e-6) => Math.abs(v - e) <= tol;

    const dragPath = async (from, points) => {
        await page.mouse.move(from.x, from.y, { steps: 4 });
        await page.mouse.down();
        for (const [x, y] of points) {
            for (let i = 1; i <= 6; i++) {
                await page.mouse.move(from.x + (x - from.x) * i / 6, from.y + (y - from.y) * i / 6, { steps: 2 });
                await page.waitForTimeout(40);
            }
        }
        await page.mouse.up();
        await page.waitForTimeout(300);
    };
    /** Out to +dx,+dy and back to the press pixel in the same gesture. */
    const dragBack = (from, dx, dy) => dragPath(from, [[from.x + dx, from.y + dy], [from.x, from.y]]);

    // findHandle scans for the set/axis the probe reports under the cursor.
    const findHandle = async (set, axis, radius = 140) => {
        const hub = await tip("X", 0);
        for (let dx = -radius; dx <= radius; dx += 20) {
            for (let dy = -radius; dy <= radius; dy += 20) {
                await page.mouse.move(hub.x + dx, hub.y + dy);
                if ((await hover()) === `${set}:${axis}`) return { x: hub.x + dx, y: hub.y + dy };
            }
        }
        return null;
    };

    // One cube, created by the user so its create sits at the undo stack's base.
    await page.locator(".menubar-item", { hasText: "GameObject" }).click();
    await page.locator(".ctx-item", { hasText: "3D Object" }).first().hover();
    await page.locator(".ctx-item", { hasText: "Cube" }).last().click();
    await page.waitForTimeout(500);
    check("the cube exists", (await names()).includes("Cube"), (await names()).join(","));

    await page.keyboard.press("Control+s");
    await page.waitForTimeout(600);
    check("saved before the drags", (await status()) === "Saved" && (await dot()) === 0, await status());

    await page.locator("app-hierarchy li", { hasText: "Cube" }).first().click();
    await page.waitForTimeout(300);

    // ── 1. a real turn: +15° snapped, one undo entry ──
    await page.keyboard.press("e");
    await page.waitForTimeout(350);
    let ring = await findHandle("rotate", "Y");
    check("the rotate Y ring is reachable", !!ring, await hover());
    if (!ring) return;

    await page.keyboard.down("Control");
    await dragPath(ring, [[ring.x + 30, ring.y]]);
    await page.keyboard.up("Control");
    let cube = await tf("Cube");
    // The default snap step is 15°; 30 px on the ring at this camera gives one
    // of its steps (the sign follows the ring's handedness, not the test).
    check("a snapped turn lands on a 15° step",
        cube && cube.euler.y !== 0 && near(cube.euler.y - Math.round(cube.euler.y / 15) * 15, 0, 1e-3),
        JSON.stringify(cube?.euler));
    check("the turn makes the scene unsaved", (await status()) === "Unsaved" && (await dot()) === 1,
        `${await status()}/${await dot()}`);

    await page.keyboard.press("Control+z");
    await page.waitForTimeout(700);
    await page.locator("app-hierarchy li", { hasText: "Cube" }).first().click();
    await page.waitForTimeout(300);
    cube = await tf("Cube");
    check("one Ctrl+Z returns the start rotation (one undo entry)",
        cube && near(cube.euler.y, 0, 1e-3), JSON.stringify(cube?.euler));
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(600);

    // ── 2. drag out and back: the start pose, no undo entry ──
    ring = await findHandle("rotate", "Y");
    check("the ring is still reachable after the undo", !!ring, await hover());
    if (!ring) return;
    const beforeTurn = await tf("Cube");
    await page.keyboard.down("Control");
    await dragBack(ring, 30, 0);
    await page.keyboard.up("Control");
    const afterTurn = await tf("Cube");
    check("a turn dragged back leaves the start rotation",
        afterTurn && near(afterTurn.euler.y, beforeTurn.euler.y, 1e-6)
        && near(afterTurn.euler.x, beforeTurn.euler.x, 1e-6)
        && near(afterTurn.euler.z, beforeTurn.euler.z, 1e-6),
        JSON.stringify([beforeTurn?.euler, afterTurn?.euler]));
    check("and leaves the document Saved", (await status()) === "Saved" && (await dot()) === 0,
        `${await status()}/${await dot()}`);

    await page.keyboard.press("Control+z");
    await page.waitForTimeout(800);
    check("the next Ctrl+Z undoes the create (no transform entry was pushed)",
        !(await names()).includes("Cube"), (await names()).join(","));

    // ── 3. the scale branch, same contract ──
    // The undo reloaded the scene; build a fresh cube for the scale moves.
    await page.locator(".menubar-item", { hasText: "GameObject" }).click();
    await page.locator(".ctx-item", { hasText: "3D Object" }).first().hover();
    await page.locator(".ctx-item", { hasText: "Cube" }).last().click();
    await page.waitForTimeout(500);
    await page.locator("app-hierarchy li", { hasText: "Cube" }).first().click();
    await page.waitForTimeout(300);
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(600);

    await page.keyboard.press("r");
    await page.waitForTimeout(350);
    let box = await findHandle("scale", "X");
    check("the scale X box is reachable", !!box, await hover());
    if (!box) return;

    await page.keyboard.down("Control");
    await dragPath(box, [[box.x + 40, box.y]]);
    await page.keyboard.up("Control");
    cube = await tf("Cube");
    check("a snapped scale drag changes the scale and snaps the step",
        cube && !near(cube.localScale.x, 1, 1e-9)
        && near(Math.round(cube.localScale.x * 10) / 10, cube.localScale.x, 1e-6),
        JSON.stringify(cube?.localScale));
    check("the scale drag makes the scene unsaved", (await status()) === "Unsaved" && (await dot()) === 1,
        `${await status()}/${await dot()}`);

    await page.keyboard.press("Control+z");
    await page.waitForTimeout(700);
    await page.locator("app-hierarchy li", { hasText: "Cube" }).first().click();
    await page.waitForTimeout(300);
    cube = await tf("Cube");
    check("one Ctrl+Z returns the start scale (one undo entry)",
        cube && near(cube.localScale.x, 1, 1e-9), JSON.stringify(cube?.localScale));
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(600);

    box = await findHandle("scale", "X");
    check("the scale box is still reachable after the undo", !!box, await hover());
    if (!box) return;
    const beforeScale = await tf("Cube");
    await page.keyboard.down("Control");
    await dragBack(box, 40, 0);
    await page.keyboard.up("Control");
    const afterScale = await tf("Cube");
    check("a scale dragged back leaves the start scale and position",
        afterScale && near(afterScale.localScale.x, beforeScale.localScale.x, 1e-9)
        && near(afterScale.localScale.y, beforeScale.localScale.y, 1e-9)
        && near(afterScale.localScale.z, beforeScale.localScale.z, 1e-9)
        && near(afterScale.position.x, beforeScale.position.x, 1e-6)
        && near(afterScale.position.y, beforeScale.position.y, 1e-6)
        && near(afterScale.position.z, beforeScale.position.z, 1e-6),
        JSON.stringify([beforeScale, afterScale]));
    check("and leaves the document Saved", (await status()) === "Saved" && (await dot()) === 0,
        `${await status()}/${await dot()}`);

    await page.keyboard.press("Control+z");
    await page.waitForTimeout(800);
    check("the next Ctrl+Z undoes the create (the scale drag pushed nothing)",
        !(await names()).includes("Cube"), (await names()).join(","));

    check("no page errors", noErrors(page), page.logs.join(" | "));
});
