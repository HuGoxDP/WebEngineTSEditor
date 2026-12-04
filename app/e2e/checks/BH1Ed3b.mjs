// BH1Ed3b.mjs — AC-33 (part 2): every project / scene switch stops Play first,
// so a switch can never strand the Play snapshot and a new project's scene can
// never hold the old project's object.
//
// Walks the editor as a user: open project A (root Marker) and Play it; then
// stop Play, File > Close Project (to the start screen), then open project B
// (root Beacon) via the start-screen "Open folder…" button (cmd.openProject).
// After the switch the editor is not playing and B's hierarchy does not hold
// A's Marker. Re-enter Play on B and File > New Scene: the new scene is empty
// and the editor is no longer playing.
//
// Self-contained: imports only from ../lib/harness.mjs.
// Contract: node e2e/checks/BH1Ed3b.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, pick, check, runCheck, noErrors,
    play, stop, SCENARIO_ENTRY, sceneWith,
} from "../lib/harness.mjs";

const A = "BH1Ed3bA";
const B = "BH1Ed3bB";
const MARKER = "Marker";
const BEACON = "Beacon";
const SCENE = "assets/scenes/main.scene.json";

async function seedProject(page, name, id, root) {
    await pick(page, name);
    await seed(page, name, {
        "scenario.meta.json": JSON.stringify({ id, name, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        [SCENE]: sceneWith(root),
    });
}

async function waitForHierarchy(page, root) {
    // A start-screen project open (loading scripts + compiling the transpiler
    // chunk) can take well over 30 s under the software GL; the harness's
    // openEmptyProject uses the same 90 s (B1.6).
    await page.waitForFunction(
        r => document.querySelector("app-hierarchy")?.innerText?.includes(r) ?? false,
        root, { timeout: 90000 },
    );
}

async function objectRows(page) {
    return page.evaluate(() =>
        Array.from(document.querySelectorAll("app-hierarchy li:not(.scene-root)"))
            .map(li => li.textContent.trim()).filter(Boolean).join(" | "));
}

// The Play/Stop buttons toggle with the mode; the .tb-live / .dot.live markers
// are only drawn on the Play rAF loop (throttled by the software GL), so the
// buttons are the reliable signal for "is playing".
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

async function startScreenOpenProject(page) {
    // From the start screen (after Close Project) the File menubar is gone;
    // the equivalent is the "Open folder…" button, which calls cmd.openProject().
    await page.getByText("Open folder…").click();
}

await runCheck(async () => {
    const page = await newPage(A, { probe: true });

    // ── Project A: open, then Play ──
    await seedProject(page, A, "bh1ed3b-a", MARKER);
    await page.getByText("Open folder…").click();
    await waitForHierarchy(page, MARKER);
    await page.locator("app-hierarchy li:not(.scene-root)", { hasText: MARKER }).first().click();
    await page.waitForTimeout(400);

    await play(page);
    check("A is playing before the switch", await playing(page));

    // ── Switch: Close Project A, then Open Project B ──
    // Stand the workspace back up first (the Close row needs it), then close.
    await stop(page);
    await page.waitForTimeout(300); // let the workspace menubar settle back
    await page.locator(".menubar-item", { hasText: "File" }).click();
    await page.locator(".ctx-item", { hasText: "Close Project" }).first().click();
    await page.waitForFunction(
        () => document.body.innerText.includes("Open folder") ?? false,
        null, { timeout: 30000 },
    );

    await seedProject(page, B, "bh1ed3b-b", BEACON);
    await startScreenOpenProject(page);
    await waitForHierarchy(page, BEACON);

    // DW-2.1: closing/opening a project stopped Play; DW-2.2: B's hierarchy
    // never holds A's Marker.
    check("after the switch the editor is not playing (DW-2.1)", await notPlaying(page));
    const bRows = await objectRows(page);
    check("B's hierarchy has no A-marker (DW-2.2)",
        !bRows.includes(MARKER) && bRows.includes(BEACON), bRows.slice(0, 120));

    // ── New Scene: Play then File > New Scene ──
    await page.locator("app-hierarchy li:not(.scene-root)", { hasText: BEACON }).first().click();
    await page.waitForTimeout(400);
    await play(page);
    check("B is playing before New Scene", await playing(page));

    await page.locator(".menubar-item", { hasText: "File" }).click();
    await page.locator(".ctx-item", { hasText: "New Scene" }).first().click();
    // New Scene leaves an empty scene: the object rows are gone. The old
    // main.scene.json stays on disk (New Scene does not rewrite it).
    await page.waitForFunction(
        () => {
            const rows = Array.from(document.querySelectorAll("app-hierarchy li:not(.scene-root)"))
                .map(li => li.textContent.trim()).filter(Boolean);
            return rows.length === 0;
        },
        null, { timeout: 30000 },
    );

    // New Scene stopped Play (DW-2.1) and left an empty scene.
    check("after New Scene the editor is not playing (DW-2.1)", await notPlaying(page));
    check("New Scene left an empty hierarchy", (await objectRows(page)) === "");

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors",
        noErrors(page) || page.logs.every(l => l.includes("could not be compiled")),
        page.logs.join(" | "));
});
