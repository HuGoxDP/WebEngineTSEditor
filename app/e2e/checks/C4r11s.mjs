// C4r11s.mjs — C4r11 Phase 1: a Code-tab save is safe when the focus check is
// in flight or the file is gone, and a plain save never asks anything.
//
// Walks the editor as a user:
//   DW-1.4: Ctrl+S with the file present and unchanged writes with no dialog.
//   DW-1.3: the next Ctrl+S after that save (and its reload) asks nothing.
//   DW-1.2: a Ctrl+S pressed while the focus check owns the disk-read window
//     is held, not dropped: when the check ends the typed text is on disk and
//     the unsaved mark is gone.
//   DW-1.1: Ctrl+S on a script renamed (and, separately, deleted) outside the
//     editor writes nothing, keeps the original path absent, shows
//     `code.savedFileGone`, and leaves the buffer dirty with its text.
//
// Self-contained: new file, imports only from ../lib/harness.mjs. Contract:
//   node e2e/checks/C4r11s.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, readDisk, check, runCheck, noErrors,
    dialogTitle, dialogButton, holdScriptRead,
    SCENARIO_ENTRY, sceneWith,
} from "../lib/harness.mjs";

const FOLDER = "C4r11sSave";
const PATH = "scripts/Scenario.ts";
const MOVED = "scripts/Moved.ts";
const SAVE_MARK = "// C4R11S_PLAIN_SAVE";
const QUEUED_MARK = "// C4R11S_QUEUED_SAVE";
const RENAMED_MARK = "// C4R11S_BUFFER_KEPT";
const GONE_MESSAGE = `${PATH} was deleted or renamed outside the editor — not saved`;

async function openScript(page) {
    await page.locator(".pane-tab", { hasText: "Project" }).first().click();
    await page.waitForTimeout(250);
    const asset = page.locator(".proj .asset", { hasText: "Scenario.ts" }).first();
    if (await asset.count() === 0) {
        await page.locator(".proj .folders .folder", { hasText: "scripts" }).first().click();
        await page.waitForTimeout(350);
    }
    await asset.dblclick();
    await page.locator(".monaco-editor").waitFor({ timeout: 20000 });
    await page.waitForTimeout(350);
}

async function appendText(page, text) {
    await page.locator(".monaco-editor textarea").focus();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(text);
    await page.waitForTimeout(250);
}

async function readBuffer(page) {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.locator(".monaco-editor textarea").focus();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+c");
    return await page.evaluate(() => navigator.clipboard.readText());
}

const pressSave = async page => {
    await page.locator(".monaco-editor textarea").focus();
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(900);
};

/** Writes `to` with the file's text and removes `from` — a rename outside. */
const renameDisk = (page, folder, from, to) => page.evaluate(async ([name, a, b]) => {
    const root = await navigator.storage.getDirectory();
    const base = await root.getDirectoryHandle(name);
    let src = base;
    const ap = a.split("/");
    for (const part of ap.slice(0, -1)) src = await src.getDirectoryHandle(part);
    const text = await (await (await src.getFileHandle(ap.at(-1))).getFile()).text();
    let dst = base;
    const bp = b.split("/");
    for (const part of bp.slice(0, -1)) dst = await dst.getDirectoryHandle(part, { create: true });
    const w = await (await dst.getFileHandle(bp.at(-1), { create: true })).createWritable();
    await w.write(text);
    await w.close();
    await src.removeEntry(ap.at(-1));
}, [folder, from, to]);

const removeDisk = (page, folder, path) => page.evaluate(async ([name, file]) => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    const parts = file.split("/");
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    await dir.removeEntry(parts.at(-1));
}, [folder, path]);

const focusWindow = page => page.evaluate(() => window.dispatchEvent(new Event("focus")));

await runCheck(async () => {
    const page = await newPage(FOLDER);
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "c4r11s-save", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": sceneWith("Spinner"),
    });
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 90000 });
    await page.waitForTimeout(600);
    await openScript(page);
    check("Scenario.ts opens in the Code tab",
        (await page.locator(".code-name").first().innerText()).includes("Scenario.ts"));

    const dot = async () => (await page.locator(".code-head .dot.unsaved").count()) > 0;
    const dlgCount = async () => await page.locator(".dlg").count();

    // DW-1.4: a plain save writes and asks nothing.
    await appendText(page, "\n" + SAVE_MARK + "\n");
    check("typing marks the script dirty", await dot());
    await pressSave(page);
    check("saving an unchanged file asks nothing (DW-1.4)", (await dlgCount()) === 0);
    check("the typed text is on disk", (await readDisk(page, FOLDER, PATH)).includes(SAVE_MARK));
    check("the unsaved mark is gone", !(await dot()));

    // DW-1.3: the next save after save+reload asks nothing either.
    await pressSave(page);
    check("the next save asks nothing (DW-1.3)", (await dlgCount()) === 0);

    // DW-1.2: a press during the focus check is held, then lands (DEBT-3).
    await appendText(page, "\n" + QUEUED_MARK + "\n");
    check("the queued-save marker makes the buffer dirty", await dot());
    await holdScriptRead(page);
    await focusWindow(page);
    await page.waitForFunction(() => window.__scriptReadHeld === true, null, { timeout: 10000 });
    check("the focus check owns the disk-read window", true);
    await pressSave(page);
    check("the held press does not write during the check",
        !(await readDisk(page, FOLDER, PATH)).includes(QUEUED_MARK));
    await page.evaluate(() => window.__releaseScriptRead());
    await page.waitForFunction(
        () => document.querySelector(".code-head .dot.unsaved") === null, null, { timeout: 20000 });
    await page.waitForTimeout(600);
    check("the held press saves once the check ends (DW-1.2)",
        (await readDisk(page, FOLDER, PATH)).includes(QUEUED_MARK));
    check("and the unsaved mark is gone", !(await dot()));

    // DW-1.1a: the file renamed outside — the press writes nothing.
    await appendText(page, "\n" + RENAMED_MARK + "\n");
    check("the rename-case buffer is dirty", await dot());
    await renameDisk(page, FOLDER, PATH, MOVED);
    await pressSave(page);
    check("a renamed file raises the gone message",
        (await page.locator(".dlg").count()) === 1 && (await dialogTitle(page).innerText()) === GONE_MESSAGE);
    await dialogButton(page, "OK").click();
    await page.waitForTimeout(400);
    check("the renamed file is not recreated", (await readDisk(page, FOLDER, PATH)) === null);
    check("the new name keeps its text",
        (await readDisk(page, FOLDER, MOVED)).includes("ScenarioBehaviour"));
    check("the buffer stays dirty with its text",
        await dot() && (await readBuffer(page)).includes(RENAMED_MARK));

    // DW-1.1b: the file deleted outside — same refusal, no write.
    await seed(page, FOLDER, { [PATH]: SCENARIO_ENTRY });
    await focusWindow(page);
    await page.waitForTimeout(300);
    if ((await page.locator(".dlg").count()) > 0) {
        // The focus check sees the restored file as changed outside; keeping
        // the buffer is what an author does before deleting it again.
        await dialogButton(page, "Keep mine").click();
        await page.waitForTimeout(500);
    }
    await appendText(page, "\n" + SAVE_MARK + "_AGAIN\n");
    await removeDisk(page, FOLDER, PATH);
    await pressSave(page);
    check("a deleted file raises the gone message",
        (await page.locator(".dlg").count()) === 1
        && (await dialogTitle(page).innerText()) === GONE_MESSAGE);
    await dialogButton(page, "OK").click();
    await page.waitForTimeout(400);
    check("the deleted file stays absent", (await readDisk(page, FOLDER, PATH)) === null);
    check("the buffer stays dirty after the refusal", await dot());

    check("no page errors", noErrors(page), page.logs.join(" | "));
});
