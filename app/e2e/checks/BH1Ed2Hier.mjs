// BH1Ed2Hier.mjs — AC-32 (hierarchy): a right-click keeps a multi-selection,
// and Duplicate acts on the whole set.
//
// Seeds three empty siblings, Ctrl-selects all three in the hierarchy, then
// right-clicks one of them: the selection must stay three, the menu's Duplicate
// must create three copies (six objects), and a right-click on a row outside the
// selection must fall back to single-select.
//
// Self-contained: imports only from ../lib/harness.mjs; no existing e2e file,
// harness, runner or package.json is changed.
// Contract: node e2e/checks/BH1Ed2Hier.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, check, runCheck, noErrors, SCENARIO_ENTRY,
} from "../lib/harness.mjs";

const FOLDER = "BH1Ed2Hier";

const empty = name => ({
    name,
    active: true,
    transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
    },
    components: [],
    children: [],
});

const SCENE = JSON.stringify({
    name: "BH1Ed2Hier",
    version: 1,
    roots: [empty("HierA"), empty("HierB"), empty("HierC")],
}, null, 2) + "\n";

const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

await runCheck(async () => {
    const page = await newPage(FOLDER, { probe: true });
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "bh1-ed2-hier", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": SCENE,
    });
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 90000 });
    await page.waitForFunction(
        () => ["HierA", "HierB", "HierC"].every(n =>
            (document.querySelector("app-hierarchy")?.innerText ?? "").includes(n)),
        null, { timeout: 30000 },
    );
    await page.waitForTimeout(700);

    const selection = () => page.evaluate(() => window.__wetsProbe.selection());
    const row = name => page.locator("app-hierarchy ul.tree > li", { hasText: name }).first();
    const rows = () => page.locator("app-hierarchy ul.tree > li").count();

    check("the hierarchy shows the scene root and three objects", (await rows()) === 4, String(await rows()));

    // ── DW-3.1: Ctrl-select three, right-click one, Duplicate ──
    await row("HierA").click();
    await row("HierB").click({ modifiers: ["Control"] });
    await row("HierC").click({ modifiers: ["Control"] });
    await page.waitForTimeout(300);
    check("Ctrl+click selects all three", same(await selection(), ["HierA", "HierB", "HierC"]),
        JSON.stringify(await selection()));

    await row("HierA").click({ button: "right" });
    await page.waitForTimeout(300);
    const kept = await selection();
    check("DW-3.1 right-clicking a selected row keeps the multi-selection",
        same(kept, ["HierA", "HierB", "HierC"]), JSON.stringify(kept));

    await page.locator(".ctx-item", { hasText: "Duplicate" }).click();
    await page.waitForTimeout(500);
    const afterRows = await rows();
    const after = await selection();
    check("DW-3.1 Duplicate creates one copy per selected object (six objects)",
        afterRows === 7, String(afterRows));
    check("the copies are selected and named (Clone)",
        after.length === 3 && after.every(n => n.endsWith("(Clone)")), JSON.stringify(after));

    // ── DW-3.2: a right-click outside the selection is a single-select ──
    // HierB's original row is outside the clone selection; the originals come
    // first, so `.first()` is the original.
    await row("HierB").click({ button: "right" });
    await page.waitForTimeout(300);
    const single = await selection();
    check("DW-3.2 right-clicking an unselected row selects only it",
        same(single, ["HierB"]), JSON.stringify(single));

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors", noErrors(page), page.logs.join(" | "));
});
