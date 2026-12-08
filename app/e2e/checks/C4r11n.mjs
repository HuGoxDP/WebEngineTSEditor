// C4r11n.mjs — pins DW-2.4: a Library add around its awaits aborts cleanly.
//
// DW-2.4 (plan): "slowLibraryWrite(page, ...) holds the add; the target is
// deleted in the hierarchy before the first await resolves: afterwards
// scripts/library/<Name>.ts does not exist on disk when the path was null at
// click time. If the delete cannot be timed before the click handler,
// select-then-delete-then-trigger the command ... and assert no file and no
// history entry."
//
// Leg A (path null at click time): the selected object is destroyed from under
// the selection (engine `destroyImmediate`, the way a script would), so
// `_pathOf(selected)` is null when the Library entry is clicked. The add must
// write no `scripts/library/Rotator.ts` and record no history entry: the first
// undo is still the `Create GameObject` that ran before it, and its snapshot —
// taken before the external destroy — brings Spinner back.
//
// Leg B (target deleted while the write is held): `slowLibraryWrite` holds
// `scripts/library/LookAtCamera.ts` open and the target is deleted through the
// hierarchy inside the hold. The write lands (the path was valid at click
// time); the reload rebuilds the scene, the attach then finds no object at the
// saved path and aborts — no component, no history entry, no selection. The
// first undo is therefore the Delete, which restores the object.
//
// Self-contained: new file, imports only from ../lib/harness.mjs; no existing
// e2e file, harness, runner or package.json is changed. Contract:
//   node e2e/checks/C4r11n.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, check, runCheck, noErrors, diskState,
    slowLibraryWrite, SCENARIO_ENTRY, sceneWith,
} from "../lib/harness.mjs";

const LEG_A = "C4r11nNull";
const LEG_B = "C4r11nHeld";
const ROOT = "Spinner";
const CREATED = "GameObject";
const LIB_A = "Rotator";
const LIB_B = "LookAtCamera";

const meta = (id, name) => JSON.stringify({ id, name, version: "1.0.0" }, null, 2) + "\n";

const openProject = async (page, folder) => {
    await seed(page, folder, {
        "scenario.meta.json": meta(folder.toLowerCase(), folder),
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

const hierarchyText = page => page.locator("app-hierarchy").innerText();
const hierarchyHas = async (page, name) => (await hierarchyText(page)).includes(name);

const libraryFiles = async (page, folder) =>
    (await diskState(page, folder)).filter(p => p.startsWith("scripts/library/"));

const addFromLibrary = async (page, name) => {
    await page.locator(".insp-body .add-comp", { hasText: "Add component" }).first().click();
    await page.waitForTimeout(300);
    await page.locator(".add-list li", { hasText: name }).first().click();
};

const undoEnabled = page =>
    page.locator(".tb-btn[title^='Undo']").first().isDisabled().then(d => !d);

const selection = page => page.evaluate(() => window.__wetsProbe?.selection() ?? []);

await runCheck(async () => {
    // ── Leg A: path null at click time — no file, no history entry ──────────
    const page = await newPage(LEG_A, { probe: true });
    await openProject(page, LEG_A);

    check("precondition: the project has no library file",
        !(await libraryFiles(page, LEG_A)).includes(`scripts/library/${LIB_A}.ts`),
        (await libraryFiles(page, LEG_A)).join(",") || "(none)");

    // One real undo step first, so the rejected add's silence is observable:
    // Alt+Shift+N is the editor's Create Empty (Chrome steals Ctrl+Shift+N).
    await page.keyboard.press("Alt+Shift+N");
    await page.waitForFunction(
        n => (document.querySelector("app-hierarchy")?.innerText ?? "").includes(n),
        CREATED, { timeout: 10000 },
    );
    check("precondition: Create is the current undo step", await undoEnabled(page));

    // Select the root and destroy it from under the selection, as a script's
    // destroyImmediate does: the selection still names it, so `_pathOf` is null
    // when the Library entry is clicked.
    await page.locator("app-hierarchy li", { hasText: ROOT }).first().click();
    await page.waitForTimeout(300);
    const destroyed = await page.evaluate(n => {
        const eng = window.__wetsEngine;
        const target = eng.SceneManager.activeScene.getRootGameObjects().find(g => g.name === n);
        if (!target) return `missing root ${n}`;
        target.destroyImmediate();
        return target.exists() ? "still exists" : null;
    }, ROOT);
    check("the add target is destroyed", destroyed === null, String(destroyed));
    check("the destroyed target is still the selection (stale)",
        (await selection(page)).includes(ROOT), JSON.stringify(await selection(page)));

    // Clicked with a null path: nothing may land on disk or in the undo stack.
    await addFromLibrary(page, LIB_A);
    await page.waitForTimeout(600);
    check("no scripts/library/Rotator.ts on disk (DW-2.4)",
        !(await libraryFiles(page, LEG_A)).includes(`scripts/library/${LIB_A}.ts`),
        (await libraryFiles(page, LEG_A)).join(",") || "(none)");

    // The first undo is the Create, whose snapshot predates the external
    // destroy, so Spinner comes back and the GameObject goes. An add step on
    // top would undo onto the destroyed scene instead.
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(800);
    check("the first undo restores the pre-Create scene, not an empty one",
        await hierarchyHas(page, ROOT) && !(await hierarchyHas(page, CREATED)),
        await hierarchyText(page));

    check("no native dialogs were used (leg A)", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors (leg A)", noErrors(page), page.logs.join(" | "));

    // ── Leg B: target deleted inside the held write — no attach, no entry ───
    const live = await newPage(LEG_B, { probe: true });
    await openProject(live, LEG_B);
    check("precondition: leg B has no library file",
        !(await libraryFiles(live, LEG_B)).includes(`scripts/library/${LIB_B}.ts`),
        (await libraryFiles(live, LEG_B)).join(",") || "(none)");

    // Hold the library file's close inside the add (the C4r5 recipe); the path
    // is valid at click time, so the file itself is expected to land.
    await slowLibraryWrite(live, `${LIB_B}.ts`, 4000);
    await addFromLibrary(live, LIB_B);
    await live.waitForFunction(() => window.__libWriteClosing === true, null, { timeout: 15000 });

    // Inside the hold, delete the target through the editor's own Delete.
    await live.locator("app-hierarchy li", { hasText: ROOT }).first().click();
    await live.keyboard.press("Delete");
    await live.waitForFunction(
        n => !(document.querySelector("app-hierarchy")?.innerText ?? "").includes(n),
        ROOT, { timeout: 10000 },
    );
    check("the target is deleted while the add is held", !(await hierarchyHas(live, ROOT)));

    // The write lands, the reload re-registers the class; the attach then finds
    // no object at the saved path and must stop without a history entry.
    await live.waitForFunction(
        () => window.__wetsProbe?.scriptClass("LookAtCamera") !== null,
        null, { timeout: 30000 },
    );
    await live.waitForTimeout(1200);
    check("the held write landed at scripts/library/LookAtCamera.ts",
        (await libraryFiles(live, LEG_B)).includes(`scripts/library/${LIB_B}.ts`),
        (await libraryFiles(live, LEG_B)).join(",") || "(none)");
    check("the deleted target is still gone after the reload", !(await hierarchyHas(live, ROOT)));
    check("the aborted add stole no selection", (await selection(live)).length === 0,
        JSON.stringify(await selection(live)));

    // The Delete is the top step; only then does the first undo bring it back.
    check("Delete is the current undo step (the add recorded nothing)", await undoEnabled(live));
    await live.keyboard.press("Control+z");
    await live.waitForTimeout(800);
    check("the first undo restores the deleted target (DW-2.4)", await hierarchyHas(live, ROOT),
        await hierarchyText(live));

    check("no native dialogs were used (leg B)", live.nativeDialogs === 0, String(live.nativeDialogs));
    check("no unexpected page errors (leg B)", noErrors(live), live.logs.join(" | "));
});
