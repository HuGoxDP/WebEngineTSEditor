// BH1DEd1.mjs — BH1-DEd P1 (DEBT -74): a Library add whose target path no longer
// resolves must write nothing.
//
// `CommandsService.addLibrary` resolves the selected object's path up front and,
// at base, still copies the entry's source into `scripts/library/<Name>.ts`
// before the add aborts when the path is null. The guard added here aborts the
// whole add before the write lands.
//
// DW-1.1 (the RED precondition): a selection that still names an object whose
// path no longer resolves — the object was destroyed behind the selection's
// back, as a script's `destroyImmediate` would, and nothing in the editor
// clears the selection on an external destroy. The add must not create the
// library file.
//
// DW-1.2: a normal add (live target) still writes the file and attaches the
// component — also proven by C4r12a staying green.
//
// Self-contained: imports only from ../lib/harness.mjs. Contract:
//   node e2e/checks/BH1DEd1.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, check, runCheck, noErrors, diskState,
    SCENARIO_ENTRY, sceneWith,
} from "../lib/harness.mjs";

const FOLDER = "BH1DEd1Null";
const NORMAL = "BH1DEd1Ok";
const ROOT = "Spinner";
const LIB = "scripts/library/Rotator.ts";

const meta = id => JSON.stringify({ id, name: id, version: "1.0.0" }, null, 2) + "\n";

async function openProject(page, folder) {
    await seed(page, folder, {
        "scenario.meta.json": meta(folder.toLowerCase()),
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": sceneWith(ROOT),
    });
    await page.getByText("Open folder…").click();
    await page.waitForFunction(
        n => document.querySelector("app-hierarchy")?.innerText?.includes(n) ?? false,
        ROOT, { timeout: 30000 },
    );
    await page.locator("app-hierarchy li", { hasText: ROOT }).first().click();
    await page.waitForTimeout(400);
}

const libFiles = (page, folder) =>
    diskState(page, folder).then(list => list.filter(p => p.startsWith("scripts/library/")));

await runCheck(async () => {
    // ── DW-1.1: no target path → no write ──────────────────────────────────────
    const page = await newPage(FOLDER, { probe: true });
    await openProject(page, FOLDER);

    check("no library file before the add (DW-1.1 precondition)",
        !(await diskState(page, FOLDER)).includes(LIB),
        (await libFiles(page, FOLDER)).join(",") || "(none)");

    // Destroy the selected root through the editor's own engine, the way a
    // script's `destroyImmediate` would. Nothing in the editor clears the
    // selection on an external destroy, so `selected()` still names it:
    // `_pathOf` sees `exists() === false` and returns null.
    const destroyed = await page.evaluate(() => {
        const eng = window.__wetsEngine;
        const roots = eng.SceneManager.activeScene.getRootGameObjects();
        const target = roots.find(g => g.name === "Spinner");
        if (!target) return false;
        target.destroyImmediate();
        return !target.exists();
    });
    check("the add target is destroyed but still selected (stale selection)", destroyed, String(destroyed));
    const sel = await page.evaluate(() => window.__wetsProbe?.selection() ?? null);
    check("the selection still names the destroyed object",
        Array.isArray(sel) && sel.includes(ROOT), JSON.stringify(sel));

    await page.locator(".insp-body .add-comp", { hasText: "Add component" }).first().click();
    await page.waitForTimeout(300);
    await page.locator(".add-list li", { hasText: "Rotator" }).first().click();
    await page.waitForTimeout(1500);

    check("no library file is written when the target path does not resolve (DW-1.1)",
        !(await diskState(page, FOLDER)).includes(LIB),
        (await libFiles(page, FOLDER)).join(",") || "(none)");

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors", noErrors(page), page.logs.join(" | "));

    // ── DW-1.2: a live target still writes and attaches ────────────────────────
    const ok = await newPage(NORMAL, { probe: true });
    await openProject(ok, NORMAL);

    await ok.locator(".insp-body .add-comp", { hasText: "Add component" }).first().click();
    await ok.waitForTimeout(300);
    await ok.locator(".add-list li", { hasText: "Rotator" }).first().click();
    await ok.waitForFunction(
        n => document.querySelector(".insp-body")?.innerText?.includes(n) ?? false,
        "Rotator", { timeout: 30000 },
    );
    await ok.waitForTimeout(500);

    check("a normal add still writes scripts/library/Rotator.ts (DW-1.2)",
        (await diskState(ok, NORMAL)).includes(LIB),
        (await libFiles(ok, NORMAL)).join(",") || "(none)");
    check("a normal add attaches the Rotator component (DW-1.2)",
        await ok.locator(".insp-body .comp", { hasText: "Rotator" }).count() >= 1,
        "no Rotator section");
    check("no unexpected page errors on the normal add", noErrors(ok), ok.logs.join(" | "));
});
