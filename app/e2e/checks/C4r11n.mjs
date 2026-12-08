// C4r11n.mjs — pins DW-2.4, the two aborts of a Library add around its awaits
// (C4r11 Phase 2, amendment E / DEBT -74).
//
// Leg A (path null at click time): the selection names an object destroyed
// from under it, so `_pathOf` is null. The add must write nothing and record
// no history entry — proven by Ctrl+Z undoing the earlier Create, not the
// rejected add.
//
// Leg B (target deleted mid-add): `slowLibraryWrite` holds
// scripts/library/LookAtCamera.ts open, the target is deleted from the
// hierarchy inside the hold, and the attach then has nothing to land on.
// The written file stays, no component is attached and no history entry is
// pushed: the first undo restores the deleted object (C4r5), which it only
// can when the add left no step behind it.
//
// Self-contained: imports only from ../lib/harness.mjs; no existing e2e file,
// harness, runner or package.json is changed. Contract:
//   node e2e/checks/C4r11n.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, check, runCheck, noErrors, diskState, readDisk, slowLibraryWrite,
    SCENARIO_ENTRY, sceneWith,
} from "../lib/harness.mjs";

const LIVE = "C4r11nLive";
const GONE = "C4r11nGone";
const ROOT = "Spinner";
const LIB_FILE = "scripts/library/Rotator.ts";
const LIB_NAME = "LookAtCamera";

const meta = id => JSON.stringify({ id, name: id, version: "1.0.0" }, null, 2) + "\n";

const openProject = async (page, folder) => {
    await seed(page, folder, {
        "scenario.meta.json": meta(folder.toLowerCase()),
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": sceneWith(ROOT),
    });
    await page.getByText("Open folder…").click();
    await page.waitForFunction(
        n => (document.querySelector("app-hierarchy")?.innerText ?? "").includes(n),
        ROOT, { timeout: 30000 },
    );
    await page.locator("app-hierarchy li", { hasText: ROOT }).first().click();
    await page.waitForTimeout(400);
};

const addFromList = async (page, name) => {
    await page.locator(".insp-body .add-comp", { hasText: "Add component" }).first().click();
    await page.waitForTimeout(300);
    await page.locator(".add-list li", { hasText: name }).first().click();
};

const hierarchyHas = async (page, name) =>
    (await page.locator("app-hierarchy").innerText()).includes(name);

const undoEnabled = async page =>
    page.locator(".toolbar button[title^='Undo']").first().isDisabled().then(d => !d);

const clean = page => {
    const kept = page.logs.filter(l =>
        !(l.includes("GL Driver Message") && l.includes("Performance"))
        && !l.includes("GPU stall due to ReadPixels"));
    return kept.length === 0;
};

await runCheck(async () => {
    // ── Leg A: path null at click time — nothing lands, nothing records ───────
    const page = await newPage(GONE, { probe: true });
    await openProject(page, GONE);

    check("precondition: no library file on disk",
        !(await diskState(page, GONE)).includes(LIB_FILE),
        (await diskState(page, GONE)).filter(p => p.startsWith("scripts/library/")).join(","));

    // One real history step first, so "no entry from the add" is observable:
    // the rejected add must leave Create as the top step of the undo stack.
    await page.locator("canvas").first().click({ position: { x: 400, y: 300 } });
    await page.keyboard.press("Alt+Shift+N");
    await page.waitForFunction(
        () => (document.querySelector("app-hierarchy")?.innerText ?? "").includes("GameObject"),
        null, { timeout: 10000 },
    );
    check("precondition: the Create is the current undo step", await undoEnabled(page));
    check("precondition: the new object is in the hierarchy", await hierarchyHas(page, "GameObject"));

    // Back to the root: the stale selection must be the object the add targets.
    await page.locator("app-hierarchy li", { hasText: ROOT }).first().click();
    await page.waitForTimeout(400);

    // Destroy the selected root through the engine, the way a script's
    // destroyImmediate would: nothing in the editor clears the selection, so
    // `selected()` still names it and `_pathOf` returns null.
    const destroyed = await page.evaluate(() => {
        const eng = window.__wetsEngine;
        const roots = eng.SceneManager.activeScene.getRootGameObjects();
        const target = roots.find(g => g.name === "Spinner");
        if (!target) return false;
        target.destroyImmediate();
        return !target.exists();
    });
    check("the add target is destroyed but still selected (stale selection)", destroyed, String(destroyed));
    const staleSel = await page.evaluate(() => window.__wetsProbe?.selection() ?? null);
    check("the selection still names the destroyed root",
        Array.isArray(staleSel) && staleSel.includes(ROOT), JSON.stringify(staleSel));

    await addFromList(page, "Rotator");
    await page.waitForTimeout(1500);

    check("no library file is written when the path was null at click time (DW-2.4)",
        !(await diskState(page, GONE)).includes(LIB_FILE),
        (await diskState(page, GONE)).filter(p => p.startsWith("scripts/library/")).join(",") || "(none)");

    // No history entry for the rejected add: the first Ctrl+Z must undo the

    // Create, not an .Add Rotator. that was never recorded.
    await page.keyboard.press("Control+z");
    await page.waitForFunction(
        () => !(document.querySelector("app-hierarchy")?.innerText ?? "").includes("GameObject"),
        null, { timeout: 10000 },
    );
    check("the add recorded no history step — the first undo is still the Create (DW-2.4)",
        !(await hierarchyHas(page, "GameObject")));
    // The Create snapshot predates the external destroy, so undoing Create
    // brings that scene back (Spinner) — and it must not be an add step.
    await page.waitForTimeout(500);
    check("the undo restored the pre-Create scene, not a half-added component",
        await hierarchyHas(page, ROOT) && !(await hierarchyHas(page, "GameObject"))
            && (await page.locator(".insp-body .comp").count()) === 0);

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors", clean(page), page.logs.join(" | "));

    // ── Leg B: target deleted inside the held write — file stays, no history ──
    const live = await newPage(LIVE, { probe: true });
    await openProject(live, LIVE);

    // Hold the library file open inside the add (C4r5 recipe).
    await slowLibraryWrite(live, `${LIB_NAME}.ts`, 1500);

    await addFromList(live, LIB_NAME);
    await live.waitForFunction(() => window.__libWriteClosing === true, null, { timeout: 15000 });
    await live.keyboard.press("Delete");
    await live.waitForFunction(
        n => !(document.querySelector("app-hierarchy")?.innerText ?? "").includes(n),
        ROOT, { timeout: 10000 },
    );

    // The write lands and the reload re-registers the class; then the attach
    // finds no target and must stop.
    await live.waitForFunction(
        () => window.__wetsProbe?.scriptClass("LookAtCamera") !== null,
        null, { timeout: 30000 },
    );
    await live.waitForTimeout(1200);

    check("the held library file write lands on disk (DW-2.4, valid path at click)",
        (await diskState(live, LIVE)).includes(`scripts/library/${LIB_NAME}.ts`),
        (await diskState(live, LIVE)).filter(p => p.startsWith("scripts/library/")).join(",") || "(none)");
    const saved = JSON.parse(await readDisk(live, LIVE, "assets/scenes/main.scene.json"));
    check("the destroyed target got no LookAtCamera component (DW-2.4)",
        !JSON.stringify(saved?.roots ?? []).includes("LookAtCamera"),
        JSON.stringify(saved?.roots ?? []).slice(0, 120));
    check("the hierarchy no longer holds the deleted target", !(await hierarchyHas(live, ROOT)));
    check("the aborted add did not steal the selection",
        (await live.evaluate(() => window.__wetsProbe?.selection() ?? [])).length === 0,
        JSON.stringify(await live.evaluate(() => window.__wetsProbe?.selection() ?? [])));

    // The delete is the top history step; it only is when the add recorded
    // nothing after it. First undo restores the object.
    check("the delete is the current undo step (the add recorded nothing)", await undoEnabled(live));
    await live.keyboard.press("Control+z");
    await live.waitForFunction(
        n => (document.querySelector("app-hierarchy")?.innerText ?? "").includes(n),
        ROOT, { timeout: 10000 },
    );
    check("the first undo restores the deleted target (DW-2.4)", await hierarchyHas(live, ROOT));

    check("no native dialogs were used (leg B)", live.nativeDialogs === 0, String(live.nativeDialogs));
    check("no unexpected page errors (leg B)", clean(live), live.logs.join(" | "));
});
