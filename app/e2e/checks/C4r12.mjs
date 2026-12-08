// C4r12.mjs — pins Library replace guard (AC-11) and same-named root identity
// (AC-12) on the current editor build. Imports only from ../lib/harness.mjs.
import { newPage, seed, pick, readDisk, check, runCheck, noErrors, save, menu,
    dialogTitle, dialogButton, sceneWith, oneRoot, meta, SCENARIO_ENTRY } from "../lib/harness.mjs";
const ROOT = "Spinner", DRAFT = "// my own draft\n";
const dlgShown = (p, t, ms = 15000) => p.waitForFunction(
    x => (document.querySelector(".dlg-title")?.textContent ?? "").includes(x), t, { timeout: ms }
).then(() => true).catch(() => false);
const comps = (p, n) => p.locator(".insp-body .comp", { hasText: n }).count();
const addLib = async (p, n) => {
    await p.locator(".insp-body .add-comp", { hasText: "Add component" }).first().click();
    await p.waitForTimeout(300);
    await p.locator(".add-menu input").fill(n.toLowerCase());
    await p.waitForTimeout(300);
    await p.locator(".add-list li", { hasText: n }).first().click();
};
const project = (p, f, scene) => seed(p, f, {
    "scenario.meta.json": meta(f.toLowerCase(), f),
    "scripts/Scenario.ts": SCENARIO_ENTRY,
    "assets/scenes/main.scene.json": scene,
});
const openFirst = async (p, f, r) => {
    await pick(p, f);
    await p.getByText("Open folder…").click();
    await p.locator(".work").waitFor({ timeout: 30000 });
    await p.waitForFunction(x => document.querySelector("app-hierarchy")?.innerText?.includes(x) ?? false, r, { timeout: 30000 });
    await p.waitForTimeout(400);
};
const close = async p => {
    await menu(p, "File", "Close Project");
    // An installed add marks the scene dirty: Close asks before dropping it.
    await p.locator(".dlg").waitFor({ timeout: 3000 }).catch(() => {});
    if (await p.locator(".dlg").count() > 0) await p.locator(".dlg-btn", { hasText: /Don.t save/ }).last().click();
    await p.getByText("Open folder…").waitFor({ timeout: 30000 });
};
const openNext = async (p, f, r) => { await close(p); await openFirst(p, f, r); };
const waitComp = (p, n) => p.waitForFunction(
    x => document.querySelector(".insp-body")?.innerText?.includes(x) ?? false, n, { timeout: 30000 }
).catch(() => {});

await runCheck(async () => {
    const page = await newPage("C4r12Case", { probe: true });

    // AC-11 leg 1: non-empty draft -> the add asks; Cancel keeps bytes, no comp.
    await project(page, "C4r12Draft", sceneWith(ROOT));
    await seed(page, "C4r12Draft", { "scripts/library/Rotator.ts": DRAFT });
    await openFirst(page, "C4r12Draft", ROOT);
    await page.locator("app-hierarchy li", { hasText: ROOT }).first().click();
    await page.waitForTimeout(400);
    await addLib(page, "Rotator");
    const asked = await dlgShown(page, 'Replace "Rotator"?');
    check("AC-11: a non-empty Rotator.ts makes the add ask", asked);
    if (asked) {
        check("AC-11: the dialog title is the replace title",
            (await dialogTitle(page).innerText()).trim() === 'Replace "Rotator"?');
        check("AC-11: the message names scripts/library/Rotator.ts",
            (await page.locator(".dlg").last().innerText()).includes("scripts/library/Rotator.ts"));
        await dialogButton(page, "Cancel").click();
        await page.waitForTimeout(600);
    }
    check("AC-11: Cancel leaves the file byte-identical (DW-5.3)",
        (await readDisk(page, "C4r12Draft", "scripts/library/Rotator.ts")) === DRAFT);
    check("AC-11: Cancel attaches no Rotator", (await comps(page, "Rotator")) === 0);
    await close(page);

    // AC-11 leg 2: zero-byte file -> written without a dialog, comp attached.
    await project(page, "C4r12Zero", sceneWith(ROOT));
    await seed(page, "C4r12Zero", { "scripts/library/Rotator.ts": "" });
    await openFirst(page, "C4r12Zero", ROOT);
    await page.locator("app-hierarchy li", { hasText: ROOT }).first().click();
    await page.waitForTimeout(400);
    await addLib(page, "Rotator");
    await waitComp(page, "Rotator");
    check("AC-11: a zero-byte file is written without asking", (await page.locator(".dlg").count()) === 0);
    check("AC-11: a zero-byte add attaches Rotator", (await comps(page, "Rotator")) > 0);
    await close(page);

    // AC-11 leg 3: missing file -> written without a dialog, comp attached.
    await project(page, "C4r12Missing", sceneWith(ROOT));
    await openFirst(page, "C4r12Missing", ROOT);
    await page.locator("app-hierarchy li", { hasText: ROOT }).first().click();
    await page.waitForTimeout(400);
    await addLib(page, "Rotator");
    await waitComp(page, "Rotator");
    check("AC-11: a missing file is written without asking", (await page.locator(".dlg").count()) === 0);
    check("AC-11: a missing-file add attaches Rotator", (await comps(page, "Rotator")) > 0);
    await close(page);

    // AC-12: two roots both named Twin; the add keeps the second, not the first.
    await project(page, "C4r12Twin", JSON.stringify({
        name: "Seeded", version: 1, roots: [oneRoot("Twin"), oneRoot("Twin")] }));
    await openFirst(page, "C4r12Twin", "Twin");
    const twins = () => page.locator("app-hierarchy li", { hasText: "Twin" });
    check("AC-12: the scene opens with two Twin roots", (await twins().count()) === 2);
    await twins().nth(1).click();
    await page.waitForTimeout(400);
    await addLib(page, "Rotator");
    await waitComp(page, "Rotator");
    check("AC-12: the rebuild keeps two Twin roots", (await twins().count()) === 2);
    await twins().nth(0).click();
    await page.waitForTimeout(400);
    check("AC-12: the first Twin has no Rotator", (await comps(page, "Rotator")) === 0);
    await twins().nth(1).click();
    await page.waitForTimeout(400);
    check("AC-12: the second Twin has the Rotator", (await comps(page, "Rotator")) > 0);

    // AC-12 after save + reopen of the same folder.
    await save(page);
    await pick(page, "C4r12Twin");
    await menu(page, "File", "Open Project");
    await page.locator(".work").waitFor({ timeout: 30000 });
    await page.waitForFunction(() => document.querySelector("app-hierarchy")?.innerText?.includes("Twin") ?? false, null, { timeout: 30000 });
    await page.waitForTimeout(500);
    check("AC-12: the reopened scene still has two Twin roots", (await twins().count()) === 2);
    await twins().nth(0).click();
    await page.waitForTimeout(400);
    check("AC-12: after reopen the first Twin has no Rotator", (await comps(page, "Rotator")) === 0);
    await twins().nth(1).click();
    await page.waitForTimeout(400);
    check("AC-12: after reopen the second Twin has the Rotator", (await comps(page, "Rotator")) > 0);

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors",
        noErrors(page) || page.logs.every(l => l.includes("could not be compiled")), page.logs.join(" | "));
});
