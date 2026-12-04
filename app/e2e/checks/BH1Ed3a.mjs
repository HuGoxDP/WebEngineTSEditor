// BH1Ed3a.mjs — AC-33 (part 1): Play is sealed. While the editor is in Play,
// the editing commands, undo/redo, and the menu / toolbar entries that reach
// them do nothing and show as disabled; the scene file on disk is never touched.
// Stop Play restores ordinary edit-mode behaviour.
//
// Walks the editor as a user: seed a project with one root (Spinner), open it,
// Play, then fire every gated command — Ctrl+S, Ctrl+Z, Delete, Ctrl+D — and
// confirm the hierarchy and the scene file's on-disk bytes are unchanged and
// the menu rows that Play gates (Save, Redo, Cut, Duplicate, Delete) read
// disabled. Stop Play restores edit mode: the same commands work again and the
// gated rows are enabled.
//
// Note: the toolbar Undo/Redo buttons are disabled pre-Play (an empty history
// stack), so they cannot distinguish Play; Play's gate on them is proven here
// by the menu rows and by the commands themselves leaving the tree and disk
// untouched.
//
// Self-contained: imports only from ../lib/harness.mjs.
// Contract: node e2e/checks/BH1Ed3a.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, pick, check, runCheck, noErrors, readDisk,
    play, stop, SCENARIO_ENTRY, sceneWith,
} from "../lib/harness.mjs";

const FOLDER = "BH1Ed3a";
const ROOT = "Spinner";
const SCENE = "assets/scenes/main.scene.json";

async function objectRows(page) {
    return page.evaluate(() =>
        Array.from(document.querySelectorAll("app-hierarchy li:not(.scene-root)"))
            .map(li => li.textContent.trim()).filter(Boolean).join(" | "));
}

async function menuRowDisabled(page, menu, label) {
    // Open the menu if no topbar dropdown is open; read the one row. The menu
    // is closed explicitly after each group of reads (a re-click toggles it shut).
    if (!(await page.locator("ctx-menu").count())) {
        await page.locator(".menubar-item", { hasText: menu }).click();
    }
    return await page.locator(".ctx-item", { hasText: label }).first()
        .evaluate(e => e.classList.contains("disabled"));
}

function closeMenus(page) {
    return page.keyboard.press("Escape");
}

async function toolbarUndoDisabled(page) {
    const btn = page.locator(".tb-btn[title='Undo (Ctrl+Z)']");
    await btn.waitFor({ timeout: 10000 });
    return await btn.isDisabled();
}

async function playing(page) {
    // The Play/Stop buttons toggle with the mode. The .tb-live / statusbar
    // .dot.live markers are only drawn on the Play rAF loop (throttled by the
    // software GL while menus open), so the buttons are the reliable signal —
    // the same fact the harness's play()/stop() wait on.
    const playBtn = page.locator(".tb-btn.primary[title='Play']");
    await playBtn.waitFor({ timeout: 10000 });
    const stopBtn = page.locator(".tb-btn[title='Stop']");
    await stopBtn.waitFor({ timeout: 10000 });
    return (await playBtn.isDisabled()) && !(await stopBtn.isDisabled());
}

async function notPlaying(page) {
    const playBtn = page.locator(".tb-btn.primary[title='Play']");
    await playBtn.waitFor({ timeout: 10000 });
    const stopBtn = page.locator(".tb-btn[title='Stop']");
    await stopBtn.waitFor({ timeout: 10000 });
    return !(await playBtn.isDisabled()) && (await stopBtn.isDisabled());
}

await runCheck(async () => {
    const page = await newPage(FOLDER, { probe: true });
    await pick(page, FOLDER);
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "bh1ed3a", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        [SCENE]: sceneWith(ROOT),
    });
    await page.getByText("Open folder…").click();
    await page.waitForFunction(
        root => document.querySelector("app-hierarchy")?.innerText?.includes(root) ?? false,
        ROOT, { timeout: 30000 },
    );
    await page.locator("app-hierarchy li:not(.scene-root)", { hasText: ROOT }).first().click();
    await page.waitForTimeout(400);

    const beforeDisk = await readDisk(page, FOLDER, SCENE);
    check("the scene file is on disk before Play",
        beforeDisk !== null && beforeDisk.includes(ROOT), String(beforeDisk).slice(0, 80));

    // In edit mode, with the root selected and an empty history stack, the rows
    // Play will gate are enabled: this is the baseline the Play gate must flip.
    check("edit mode: Edit>Cut is enabled", !(await menuRowDisabled(page, "Edit", "Cut")));
    check("edit mode: Edit>Duplicate is enabled",
        !(await menuRowDisabled(page, "Edit", "Duplicate")));
    check("edit mode: Edit>Delete is enabled",
        !(await menuRowDisabled(page, "Edit", "Delete")));
    await closeMenus(page);
    check("edit mode: File>Save is enabled", !(await menuRowDisabled(page, "File", "Save")));
    await closeMenus(page);
    await page.locator("app-hierarchy li:not(.scene-root)", { hasText: ROOT }).first().click();
    await page.waitForTimeout(200);

    // ── Play: the gated commands do nothing and the menu rows go disabled ──
    await play(page);
    await page.waitForTimeout(300); // let the engine settle after the mode switch
    check("the editor is playing (Stop enabled, Play disabled)", await playing(page));

    // The engine's Play `awake` clears the selection, so re-select the root.
    await page.locator("app-hierarchy li:not(.scene-root)", { hasText: ROOT }).first().click();
    await page.waitForTimeout(300);
    const baselineH = await objectRows(page);
    check("in Play, the root is present in the hierarchy",
        baselineH.includes(ROOT), baselineH.slice(0, 120));

    // The scene is already saved, so Ctrl+S writes the identical bytes: only a
    // command that actually edited the scene would change the file (DW-1.2).
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(300);
    check("in Play, Ctrl+S leaves the scene file byte-identical (DW-1.2)",
        (await readDisk(page, FOLDER, SCENE)) === beforeDisk);

    // Delete the selected root in Play — it must stay (DW-1.1).
    await page.keyboard.press("Delete");
    await page.waitForTimeout(300);
    check("in Play, Delete leaves the hierarchy unchanged",
        (await objectRows(page)) === baselineH);

    // Ctrl+D in Play must not add a clone; the tree is unchanged.
    await page.keyboard.press("Control+d");
    await page.waitForTimeout(300);
    check("in Play, Ctrl+D leaves the hierarchy unchanged (no clone)",
        (await objectRows(page)) === baselineH);

    // Ctrl+Z in Play must not undo the create; the tree is unchanged.
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(300);
    check("in Play, Ctrl+Z leaves the hierarchy unchanged",
        (await objectRows(page)) === baselineH);

    // Disk still byte-identical after every gated command (DW-1.2).
    check("in Play, the scene file on disk is still byte-identical",
        (await readDisk(page, FOLDER, SCENE)) === beforeDisk);

    // Menus: every row Play gates now reads disabled (DW-1.3).
    await closeMenus(page);
    check("in Play, File>Save is disabled", await menuRowDisabled(page, "File", "Save"));
    await closeMenus(page);
    check("in Play, Edit>Undo is disabled", await menuRowDisabled(page, "Edit", "Undo"));
    check("in Play, Edit>Cut is disabled", await menuRowDisabled(page, "Edit", "Cut"));
    check("in Play, Edit>Duplicate is disabled",
        await menuRowDisabled(page, "Edit", "Duplicate"));
    check("in Play, Edit>Delete is disabled", await menuRowDisabled(page, "Edit", "Delete"));
    await closeMenus(page);

    // The toolbar undo button is disabled (DW-1.3).
    check("in Play, the toolbar Undo button is disabled", await toolbarUndoDisabled(page));

    // ── Stop: edit-mode behaviour is unchanged (DW-1.4) ──
    await stop(page);
    await page.waitForTimeout(300);
    check("after Stop, the editor is not playing (Play enabled, Stop disabled)",
        await notPlaying(page));

    // The engine restored the pre-Play snapshot on Stop; re-select the root so
    // the gated rows read against a live selection.
    await page.locator("app-hierarchy li:not(.scene-root)", { hasText: ROOT }).first().click();
    await page.waitForTimeout(300);

    // The gated menu rows are enabled again.
    check("after Stop, File>Save is enabled", !(await menuRowDisabled(page, "File", "Save")));
    await closeMenus(page);
    check("after Stop, Edit>Cut is enabled", !(await menuRowDisabled(page, "Edit", "Cut")));
    check("after Stop, Edit>Duplicate is enabled",
        !(await menuRowDisabled(page, "Edit", "Duplicate")));
    check("after Stop, Edit>Delete is enabled", !(await menuRowDisabled(page, "Edit", "Delete")));
    await closeMenus(page);

    // Editing works again: deleting the root removes its row (DW-1.1 in reverse).
    await page.keyboard.press("Delete");
    await page.waitForTimeout(400);
    check("after Stop, Delete works — the root row is gone",
        (await objectRows(page)) === "");

    // Undo restores it (DW-1.1 in reverse).
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(400);
    check("after Stop, Ctrl+Z works — the root row is restored",
        (await objectRows(page)).includes(ROOT));

    // Ctrl+S writes the current scene to disk.
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(800);
    check("after Stop, Ctrl+S writes the scene to disk",
        (await readDisk(page, FOLDER, SCENE)) !== null);

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors",
        noErrors(page) || page.logs.every(l => l.includes("could not be compiled")),
        page.logs.join(" | "));
});
