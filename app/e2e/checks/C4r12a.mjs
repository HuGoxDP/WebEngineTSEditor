// C4r12a.mjs — AC-11 case-variant guard: a Library add of `Rotator` must treat an
// existing `scripts/library/rotator.ts` (different case) as the same file.
//
// `ProjectService.exists` compares paths with strict equality, so on Windows and
// macOS a case variant counts as missing and the old guard never asked: the add
// silently replaced the author's file (or, on a case-sensitive store, left a
// second `Rotator.ts` next to it). The fix looks the name up case-insensitively
// in `_project.list(<folder>)` after a refresh, so the add asks; on confirm the
// write lands on the existing path, never a second file. A missing or zero-byte
// file is still written and the component added as today (AC-11's second half).
//
// Self-contained: new file, imports only from ../lib/harness.mjs. Contract:
//   node e2e/checks/C4r12a.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, check, runCheck, noErrors, readDisk, diskState,
    dialogTitle, dialogButton, SCENARIO_ENTRY, sceneWith,
} from "../lib/harness.mjs";

const FOLDER = "C4r12aCase";
const ROOT = "Spinner";

// The author's own draft under a differently-cased name: non-empty and it does
// not compile, so its class never registers and the Library still offers Rotator
// (AC-11: even a file that does not compile is never overwritten).
const AUTHOR = `// my own Rotator draft - broken on purpose (AC-11)
import { ScriptableBehaviour, Serializable } from "WebEngineTS";

@Serializable({ typeName: "Rotator" })
export default class Rotator extends ScriptableBehaviour {
    this is one too many
}
`;

async function dialogShown(page, title, timeout = 15000) {
    try {
        await page.waitForFunction(
            t => (document.querySelector(".dlg-title")?.textContent ?? "").includes(t),
            title, { timeout },
        );
        return true;
    } catch {
        return false;
    }
}

await runCheck(async () => {
    const page = await newPage(FOLDER, { probe: true });
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "c4r12a-case", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": sceneWith(ROOT),
        "scripts/library/rotator.ts": AUTHOR,
    });
    await page.getByText("Open folder…").click();
    await page.waitForFunction(
        (root) => document.querySelector("app-hierarchy")?.innerText?.includes(root) ?? false,
        ROOT, { timeout: 30000 },
    );
    await page.locator("app-hierarchy li", { hasText: ROOT }).first().click();
    await page.waitForTimeout(400);

    const libraryFiles = async () =>
        (await diskState(page, FOLDER)).filter(p => p.startsWith("scripts/library/") && p.endsWith(".ts"));
    const compCount = (name) => page.locator(".insp-body .comp", { hasText: name }).count();

    const addEntry = async (name) => {
        await page.locator(".insp-body .add-comp", { hasText: "Add component" }).first().click();
        await page.waitForTimeout(300);
        await page.locator(".add-menu input").fill(name.toLowerCase());
        await page.waitForTimeout(300);
        const items = await page.locator(".add-list li").allInnerTexts();
        check(`the Library offers ${name} once`, items.filter(t => t.trim() === name).length === 1, items.join(","));
        await page.locator(".add-list li", { hasText: name }).first().click();
    };
    const waitAttached = (name) => page.waitForFunction(
        n => document.querySelector(".insp-body")?.innerText?.includes(n) ?? false,
        name, { timeout: 30000 },
    ).catch(() => {});

    // 1. add Rotator with scripts/library/rotator.ts on disk: the add must ask.
    await addEntry("Rotator");
    const asked1 = await dialogShown(page, 'Replace "Rotator"?');
    check("a case-variant scripts/library/rotator.ts counts as present — the add asks", asked1);
    if (asked1) {
        check("the question is the replace dialog",
            (await dialogTitle(page).innerText()).includes('Replace "Rotator"?'));
        await dialogButton(page, "Cancel").click();
        await page.waitForTimeout(500);
    }
    await page.waitForTimeout(1500); // let any in-flight add finish
    const kept = await readDisk(page, FOLDER, "scripts/library/rotator.ts");
    check("an unconfirmed add leaves scripts/library/rotator.ts byte-identical",
        kept === AUTHOR, String(kept).slice(0, 120));
    let libFiles = await libraryFiles();
    check("no second library file (scripts/library/Rotator.ts) appears",
        libFiles.length === 1 && libFiles[0] === "scripts/library/rotator.ts", libFiles.join(","));
    check("on cancel no component is added", !asked1 || (await compCount("Rotator")) === 0,
        String(await compCount("Rotator")));

    // 2. add again and confirm: the write lands on the existing path, one file.
    await addEntry("Rotator");
    const asked2 = await dialogShown(page, 'Replace "Rotator"?');
    check("the question is asked again on the next add", asked2);
    if (asked2) await dialogButton(page, "Replace").click();
    await waitAttached("Rotator");
    check("after confirm the Rotator component is added", (await compCount("Rotator")) > 0,
        String(await compCount("Rotator")));
    libFiles = await libraryFiles();
    check("on confirm the write lands on the existing path — still exactly one library file, scripts/library/rotator.ts",
        libFiles.length === 1 && libFiles[0] === "scripts/library/rotator.ts", libFiles.join(","));
    const written = await readDisk(page, FOLDER, "scripts/library/rotator.ts");
    check("the existing file now holds the library source",
        written !== null && written.includes('typeName: "Rotator"'), String(written).slice(0, 120));

    // 3. AC-11 second half, case variant: a zero-byte mover.ts is written without
    //    a question, on its own path, and the component is added as today.
    await seed(page, FOLDER, { "scripts/library/mover.ts": "" });
    await addEntry("Mover");
    const askedMover = await dialogShown(page, 'Replace "Mover"?', 4000);
    check("a zero-byte case-variant is written without asking", !askedMover);
    await waitAttached("Mover");
    check("the Mover component is added", (await compCount("Mover")) > 0, String(await compCount("Mover")));
    libFiles = await libraryFiles();
    const movers = libFiles.filter(f => f.toLowerCase() === "scripts/library/mover.ts");
    check("the zero-byte file is healed on its own path — exactly one mover file, scripts/library/mover.ts",
        movers.length === 1 && movers[0] === "scripts/library/mover.ts", libFiles.join(","));
    const moverSrc = await readDisk(page, FOLDER, "scripts/library/mover.ts");
    check("the healed file holds the library source",
        moverSrc !== null && moverSrc.includes('typeName: "Mover"'), String(moverSrc).slice(0, 120));

    // 4. AC-11 second half, plain missing file: written and added as today.
    await addEntry("Timer");
    const askedTimer = await dialogShown(page, 'Replace "Timer"?', 4000);
    check("a missing file is written without asking", !askedTimer);
    await waitAttached("Timer");
    check("the Timer component is added", (await compCount("Timer")) > 0, String(await compCount("Timer")));
    const timers = (await diskState(page, FOLDER)).filter(p => p === "scripts/library/Timer.ts");
    check("the missing file is created as scripts/library/Timer.ts", timers.length === 1, timers.join(","));

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors",
        noErrors(page) || page.logs.every(l => l.includes("could not be compiled")), page.logs.join(" | "));
});
