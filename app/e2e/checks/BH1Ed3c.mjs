// BH1Ed3c.mjs — AC-33 (part 3): the Play-seal gaps the review found — disabling
// Save / the hierarchy context menu, no undo entry from Play, no disk reload in
// Play, and Close Project / Open Scene during Play.
// Contract: node e2e/checks/BH1Ed3c.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, pick, check, runCheck, noErrors, readDisk,
    play, stop, SCENARIO_ENTRY, sceneWith,
} from "../lib/harness.mjs";

const FOLDER = "BH1Ed3c";
const ROOT = "Spinner";
const RELOADED = "Reloaded";
const PLAY_ONLY = "GameObject"; // 'go.newName' — the object Create Empty makes
const IMPORTED = "Imported";
const SCENE = "assets/scenes/main.scene.json";
const SAVE = ".tb-btn[title='Save (Ctrl+S)']";
const UNDO = ".tb-btn[title='Undo (Ctrl+Z)']";

async function objectRows(page) {
    return page.evaluate(() =>
        Array.from(document.querySelectorAll("app-hierarchy li:not(.scene-root)"))
            .map(li => li.textContent.trim()).filter(Boolean).join(" | "));
}

async function waitForHierarchy(page, name) {
    // A start-screen open (loading scripts + compiling the transpiler chunk)
    // can take well over 30 s under the software GL (B1.6).
    await page.waitForFunction(
        n => document.querySelector("app-hierarchy")?.innerText?.includes(n) ?? false,
        name, { timeout: 90000 },
    );
}

// The Play/Stop buttons toggle with the mode and are what the harness waits on;
// the .tb-live / .dot.live markers only draw on the Play rAF loop.
async function playing(page) {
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

/** Writes a file through OPFS the way another tab or an external editor would. */
function writeDisk(page, folder, file, text) {
    return page.evaluate(async ([name, path, body]) => {
        let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
        const parts = path.split("/");
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
        const w = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
        await w.write(body);
        await w.close();
    }, [folder, file, text]);
}

/** The window regaining focus is what runs the editor's outside-change check. */
const focusWindow = page => page.evaluate(() => window.dispatchEvent(new Event("focus")));

async function ctxDisabled(page, labels) {
    const out = {};
    for (const label of labels) {
        out[label] = await page.locator(".ctx-item", { hasText: label }).first()
            .evaluate(e => e.classList.contains("disabled"));
    }
    return out;
}

async function closeMenus(page) {
    await page.keyboard.press("Escape");
    await page.locator("ctx-menu").waitFor({ state: "detached", timeout: 5000 }).catch(() => undefined);
}

await runCheck(async () => {
    const page = await newPage(FOLDER, { probe: true });
    await pick(page, FOLDER);
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "bh1ed3c", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        [SCENE]: sceneWith(ROOT),
    });
    await page.getByText("Open folder…").click();
    await waitForHierarchy(page, ROOT);
    await page.locator("app-hierarchy li:not(.scene-root)", { hasText: ROOT }).first().click();
    await page.waitForTimeout(400);

    // A copy before Play gives the hierarchy's Paste row content to offer, so
    // "disabled in Play" is the Play gate and not just an empty clipboard.
    await page.keyboard.press("Control+c");
    await page.waitForTimeout(200);

    check("edit mode: the toolbar Save button is enabled",
        !(await page.locator(SAVE).isDisabled()));

    // ── Play: Save and the hierarchy context-menu edits read disabled ──
    await play(page);
    await page.waitForTimeout(300); // let the engine settle after the mode switch
    check("the editor is playing", await playing(page));

    check("in Play the toolbar Save button is disabled (DW-2.1)",
        await page.locator(SAVE).isDisabled());

    // Play's `awake` clears the selection, so right-click the root row again.
    await page.locator("app-hierarchy li:not(.scene-root)", { hasText: ROOT }).first()
        .click({ button: "right" });
    const disabled = await ctxDisabled(page, ["Cut", "Paste", "Duplicate", "Delete"]);
    check("in Play the hierarchy context menu gates Cut", disabled.Cut === true);
    check("in Play the hierarchy context menu gates Paste", disabled.Paste === true);
    check("in Play the hierarchy context menu gates Duplicate", disabled.Duplicate === true);
    check("in Play the hierarchy context menu gates Delete (DW-2.2)", disabled.Delete === true);
    await closeMenus(page);

    // ── A create made in Play lives in the play world only (DW-1.3) ──
    await page.locator(".hier-toolbar .create-btn").click();
    await page.locator(".ctx-item", { hasText: "Create Empty" }).first().click();
    await waitForHierarchy(page, PLAY_ONLY);
    check("a create made in Play shows in the play world",
        (await objectRows(page)).includes(PLAY_ONLY));

    await stop(page);
    await page.waitForTimeout(500);
    const afterStop = await objectRows(page);
    check("Stop drops the object created in Play", !afterStop.includes(PLAY_ONLY), afterStop);
    check("Stop restores the pre-Play root", afterStop.includes(ROOT), afterStop);
    check("after Stop the toolbar Undo button is still disabled — Play left no undo entry (DW-1.3)",
        await page.locator(UNDO).isDisabled());
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(300);
    check("Ctrl+Z after Stop does not bring the play world back (DW-1.3)",
        !(await objectRows(page)).includes(PLAY_ONLY), await objectRows(page));

    // ── A scene changed on disk during Play waits for Stop (DW-1.2) ──
    await play(page);
    await page.waitForTimeout(300);
    await writeDisk(page, FOLDER, SCENE, sceneWith(RELOADED));
    await focusWindow(page);
    await page.waitForTimeout(1000);
    check("a disk change during Play is not reloaded into the play world (DW-1.2)",
        (await objectRows(page)).includes(ROOT), await objectRows(page));
    check("the disk change did not end Play", await playing(page));

    await stop(page);
    await focusWindow(page);
    await waitForHierarchy(page, RELOADED);
    check("after Stop the next focus reloads the disk scene (DW-1.2)",
        (await objectRows(page)).includes(RELOADED) && !(await objectRows(page)).includes(ROOT));

    // ── Close Project during Play, without pressing Stop first ──
    await play(page);
    await page.waitForTimeout(300);
    await page.locator(".hier-toolbar .create-btn").click();
    await page.locator(".ctx-item", { hasText: "Create Empty" }).first().click();
    await waitForHierarchy(page, PLAY_ONLY);
    check("the play world holds the new object before Close Project",
        (await objectRows(page)).includes(PLAY_ONLY));

    await page.locator(".menubar-item", { hasText: "File" }).click();
    const closeRow = page.locator(".ctx-item", { hasText: "Close Project" }).first();
    check("File > Close Project is available during Play",
        !(await closeRow.evaluate(e => e.classList.contains("disabled"))));
    await closeRow.click();
    await page.getByText("Open folder…").waitFor({ state: "visible", timeout: 30000 });

    // Reopen the same project: it must show its own scene, not the Play world.
    await page.getByText("Open folder…").click();
    await waitForHierarchy(page, RELOADED);
    const reopened = await objectRows(page);
    check("Close Project during Play ends Play (DW: no stranded snapshot)",
        await notPlaying(page));
    check("the reopened project shows its own scene, not the pre-Play Play world",
        reopened.includes(RELOADED) && !reopened.includes(PLAY_ONLY), reopened);
    check("the reopened scene file on disk still holds its own scene",
        (await readDisk(page, FOLDER, SCENE)).includes(RELOADED));

    // ── Open Scene during Play stops Play, then loads into edit mode (DW-1.1) ──
    await play(page);
    await page.waitForTimeout(300);
    check("the editor is playing before Open Scene", await playing(page));

    await page.locator(".menubar-item", { hasText: "File" }).click();
    const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.locator(".ctx-item", { hasText: "Open Scene" }).first().click(),
    ]);
    await chooser.setFiles({
        name: "imported.scene.json",
        mimeType: "application/json",
        buffer: Buffer.from(sceneWith(IMPORTED)),
    });
    await waitForHierarchy(page, IMPORTED);
    check("Open Scene during Play stops Play (DW-1.1)", await notPlaying(page));
    const opened = await objectRows(page);
    check("Open Scene loads the picked scene into the edit world (DW-1.1)",
        opened.includes(IMPORTED) && !opened.includes(RELOADED), opened);

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors",
        noErrors(page) || page.logs.every(l => l.includes("could not be compiled")),
        page.logs.join(" | "));
});
