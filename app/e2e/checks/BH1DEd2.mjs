// BH1DEd2.mjs — BH1-DEd P2 (DEBT D-20261130T1030Z-75, -77): Code tab hygiene.
//
// DW-2.1 (DEBT -75): a project switch must drop the Code tab's file and its
// unsaved buffer. At base `CodeEditorService.file`/`dirty` survive the switch,
// so the tab still shows the previous project's script — and its Save would
// write that buffer into the same-named file of the project now open.
//
// DW-2.2 (DEBT -77): a file opened from outside `scripts/**` has no entry in
// the baseline, which is re-seeded from `scripts/**` alone. A missing stamp was
// read as "changed outside", so Save asked "Replace the changed file?" for a
// buffer this editor had just read. Only a stamp-less file under `scripts/` is
// new; anywhere else it is a file the baseline never held.
//
// DW-2.3: the new-script rule stays — a script written into `scripts/` behind
// the editor's back is still treated as new, loaded on focus, and registered.
//
// Self-contained: imports only from ../lib/harness.mjs. Contract:
// node e2e/checks/BH1DEd2.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, pick, readDisk, check, runCheck, noErrors,
    menu, dialogButton, dialogTitle,
    SCENARIO_ENTRY, sceneWith, ROTATOR,
} from "../lib/harness.mjs";

const A = "BH1DEd2A";
const B = "BH1DEd2B";
const C = "BH1DEd2C";
const SCRIPT = "scripts/Rotator.ts";
// The same path in both projects, one line apart: whatever the switch writes
// into B's copy came from A's buffer, not from B's own seed.
const B_SCRIPT = `${ROTATOR}// B's own copy — never A's buffer\n`;
// A `.ts` file outside `scripts/`: the panel opens it in the Code tab (kind
// script), the runtime never compiles it, and the baseline never seeds it.
const HELPER = `// Outside scripts/ — opened in the Code tab, never compiled.
export const help = 1;
`;
const LATE = `import { ScriptableBehaviour, Serializable } from "WebEngineTS";

@Serializable({ typeName: "LateComer" })
export default class LateComer extends ScriptableBehaviour {
}
`;

const meta = (id, name) =>
    JSON.stringify({ id, name, version: "1.0.0" }, null, 2) + "\n";

const project = (name, root, script) => ({
    "scenario.meta.json": meta(name.toLowerCase(), name),
    "scripts/Scenario.ts": SCENARIO_ENTRY,
    [SCRIPT]: script,
    "assets/scenes/main.scene.json": sceneWith(root),
});

/** Opens `name` from the Project panel and edits the buffer, so it is dirty. */
async function editInCodeTab(page, name, marker) {
    await page.locator(".pane-tab", { hasText: "Project" }).first().click();
    await page.waitForTimeout(250);
    if (await page.locator(".proj .asset", { hasText: name }).count() === 0) {
        const folder = page.locator(".proj .folders .folder", { hasText: "scripts" }).first();
        if (await folder.count() > 0) { await folder.click(); await page.waitForTimeout(350); }
    }
    await page.locator(".proj .asset", { hasText: name }).first().dblclick();
    await page.locator(".monaco-editor").waitFor({ timeout: 20000 });
    await page.waitForTimeout(400);

    await page.locator(".monaco-editor textarea").focus();
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type(marker);
    await page.locator(".code-head .dot.unsaved").waitFor({ timeout: 10000 });
    await page.waitForTimeout(250);
}

/** The save button is only enabled while the buffer is dirty. */
async function saveFromCodeTab(page) {
    await page.locator(".monaco-editor textarea").focus();
    await page.locator(".code-head .pane-btn.primary").click();
}

await runCheck(async () => {
    // ── DW-2.1: a switch drops the file and the dirty buffer ─────────────────
    const page = await newPage(A, { probe: true });
    await seed(page, A, project(A, "Alpha", ROTATOR));
    await seed(page, B, project(B, "Beta", B_SCRIPT));

    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 90000 });
    await page.waitForFunction(
        () => document.querySelector("app-hierarchy")?.innerText?.includes("Alpha") ?? false,
        null, { timeout: 30000 },
    );

    await editInCodeTab(page, "Rotator", "// A's unsaved buffer");
    check("project A's script is open and dirty before the switch (DW-2.1 precondition)",
        (await page.locator(".code-name").first().innerText()).includes("Rotator.ts"));

    // The switch: File > Open Project… picks B while A is still open.
    await pick(page, B);
    await menu(page, "File", "Open Project");
    await page.waitForFunction(
        () => document.querySelector("app-hierarchy")?.innerText?.includes("Beta") ?? false,
        null, { timeout: 60000 },
    );
    await page.waitForTimeout(600);

    const staleDot = await page.locator(".pane-tab", { hasText: "Code" })
        .first().locator(".dot.unsaved").count();
    check("after a project switch no dirty buffer survives (DW-2.1)", staleDot === 0,
        "the Code tab still marks an unsaved buffer");

    await page.locator(".pane-tab", { hasText: "Code" }).first().click();
    await page.waitForTimeout(800);
    const staleName = await page.locator(".code-name").count() === 0
        ? "" : await page.locator(".code-name").first().innerText();
    const emptyState = await page.locator(".code-empty").count();
    check("after a project switch the Code tab holds no file (DW-2.1)",
        staleName === "" && emptyState === 1,
        staleName ? `still showing ${staleName}` : "no empty state");

    check("the switch wrote nothing into B's script (DW-2.1)",
        (await readDisk(page, B, SCRIPT) ?? "").includes("B's own copy"),
        "B's copy is not what B seeded");
    await page.context().close();

    // ── DW-2.2 / DW-2.3: a stamp-less file outside scripts/, a new script ────
    const tab = await newPage(C, { probe: true });
    await seed(tab, C, {
        "scenario.meta.json": meta("bh1dded2c", C),
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "Helper.ts": HELPER,
        "assets/scenes/main.scene.json": sceneWith("Seeded"),
    });
    await tab.getByText("Open folder…").click();
    await tab.locator(".work").waitFor({ timeout: 90000 });
    await tab.waitForFunction(
        () => document.querySelector("app-hierarchy")?.innerText?.includes("Seeded") ?? false,
        null, { timeout: 30000 },
    );

    await editInCodeTab(tab, "Helper", "// stamped, then saved");
    check("a file outside scripts/ opens in the Code tab (DW-2.2 precondition)",
        (await tab.locator(".code-name").first().innerText()).includes("Helper.ts"));

    // Control: with its baseline stamp the save is quiet and lands.
    await saveFromCodeTab(tab);
    await tab.waitForTimeout(1200);
    const quiet = await tab.locator(".dlg").count();
    check("a stamped save outside scripts/ asks nothing (DW-2.2 precondition)", quiet === 0,
        quiet ? await dialogTitle(tab).innerText() : "");

    // A script written into scripts/ behind the editor's back: focus re-seeds
    // the baseline from scripts/** only, which drops Helper.ts's stamp.
    await seed(tab, C, { "scripts/components/Late.ts": LATE });
    await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
    const lateLoaded = await tab.waitForFunction(
        () => window.__wetsProbe?.scriptClass("LateComer") !== null,
        null, { timeout: 30000 },
    ).then(() => true, () => false);
    check("a new script under scripts/ is still loaded on focus (DW-2.3)", lateLoaded);

    const focusDialog = await tab.locator(".dlg").count();
    check("the focus check asks nothing for a file outside scripts/ (DW-2.2)", focusDialog === 0,
        focusDialog ? await dialogTitle(tab).innerText() : "");

    // The stamp is gone now. Saving Helper.ts must not ask to replace it.
    await tab.locator(".monaco-editor textarea").focus();
    await tab.keyboard.press("Control+End");
    await tab.keyboard.press("Enter");
    await tab.keyboard.type("// stamp-less buffer");
    await tab.locator(".code-head .dot.unsaved").waitFor({ timeout: 10000 });
    await saveFromCodeTab(tab);

    const asked = await tab.waitForFunction(
        () => !!document.querySelector(".dlg"), null, { timeout: 2500 },
    ).then(() => true, () => false);
    const askedTitle = asked ? await dialogTitle(tab).innerText().catch(() => "") : "";
    check('save of a stamp-less file outside scripts/** raises no "changed outside" prompt (DW-2.2, DEBT -77)',
        !asked, askedTitle);
    if (asked) await dialogButton(tab, "Cancel").click();
    await tab.waitForTimeout(800);

    const saved = await readDisk(tab, C, "Helper.ts");
    check("the stamp-less save still wrote the buffer (DW-2.2)",
        (saved ?? "").includes("stamp-less buffer"), saved === null ? "file missing" : saved.slice(-80));

    check("no native dialogs were used", tab.nativeDialogs === 0, String(tab.nativeDialogs));
    check("no page errors", noErrors(tab), tab.logs.join(" | "));
});
