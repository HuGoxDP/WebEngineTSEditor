// C4r6.mjs — pins the Code tab standing down on a project switch (DW-2.1).
//
// Open a script of project A in the Code tab, switch to B: the tab must show
// its empty state, and B's own Scenario.ts must open with B's text. Dirty
// variant: type in A first, the switch asks about the unsaved buffer, Discard
// drops it, the tab is empty and B's file on disk is untouched.
//
// Self-contained: imports only from ../lib/harness.mjs; no existing e2e file,
// harness, runner or package.json is changed. Contract:
//   node e2e/checks/C4r6.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, pick, menu, dialogTitle, dialogButton, check, runCheck,
    meta, sceneWith, readDisk, SCENARIO_ENTRY, noErrors,
} from "../lib/harness.mjs";

const A = "C4r6A";
const B = "C4r6B";

const PICKME = `import { ScriptableBehaviour } from "WebEngineTS";

// Pickme — the file A opens in the Code tab.
export default class Pickme extends ScriptableBehaviour {}
`;

const B_MARK = "B-SCENARIO-MARKER";
const B_SCENARIO = "// " + B_MARK + "\n" + SCENARIO_ENTRY;

const openProject = async (page, folder, rootName) => {
    await pick(page, folder);
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 30000 });
    await page.waitForFunction(
        name => (document.querySelector("app-hierarchy")?.innerText ?? "").includes(name),
        rootName, { timeout: 30000 },
    );
    await page.waitForTimeout(600);
};

const switchTo = async (page, folder, rootName, goneName) => {
    await pick(page, folder);
    await menu(page, "File", "Open Project");
    await page.waitForFunction(
        ([name, gone]) => {
            const text = document.querySelector("app-hierarchy")?.innerText ?? "";
            return text.includes(name) && !text.includes(gone);
        }, [rootName, goneName], { timeout: 30000 },
    );
    await page.locator(".work").waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
};

// Opens `name` from the Project pane; `sub` is the folder inside scripts/.
const openScript = async (page, name, sub) => {
    await page.locator(".pane-tab", { hasText: "Project" }).first().click();
    await page.locator(".proj .folders .folder", { hasText: "scripts" }).first().click();
    await page.waitForTimeout(400);
    if (sub) {
        await page.locator(".proj .folders .folder", { hasText: sub }).first().click();
        await page.waitForTimeout(400);
    }
    await page.locator(".proj .asset", { hasText: name }).first().dblclick();
    await page.locator(".monaco-editor").waitFor({ timeout: 20000 });
    await page.waitForTimeout(600);
};

const showCode = page => page.locator(".pane-tab", { hasText: "Code" }).first().click()
    .then(() => page.waitForTimeout(400));
const empty = page => page.locator(".code-empty").count().then(n => n === 1);
const codeName = page => page.locator(".code-name").first().innerText().catch(() => "");
const viewText = page => page.locator(".view-lines").first().innerText()
    .then(t => t.replace(/00a0/g, " ")).catch(() => "");

await runCheck(async () => {
    const page = await newPage(A);
    await seed(page, A, {
        "scenario.meta.json": meta(A.toLowerCase(), A),
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "scripts/components/Pickme.ts": PICKME,
        "assets/scenes/main.scene.json": sceneWith("Spinner"),
    });
    await seed(page, B, {
        "scenario.meta.json": meta(B.toLowerCase(), B),
        "scripts/Scenario.ts": B_SCENARIO,
        "assets/scenes/main.scene.json": sceneWith("BoxOffice"),
    });

    await openProject(page, A, "Spinner");
    await openScript(page, "Pickme", "components");
    check("A's script is open in the Code tab (precondition)", (await codeName(page)).includes("Pickme.ts"));

    // Clean buffer: the switch must not ask, and the tab must stand down.
    await switchTo(page, B, "BoxOffice", "Spinner");
    check("the switch asks nothing for a clean buffer", await page.locator(".dlg").count() === 0);
    await showCode(page);
    check("the Code tab shows its empty state after the switch (DW-2.1)", await empty(page), String(await page.locator(".code-empty").count()));
    check("no stale file name is left in the tab", await page.locator(".code-name").count() === 0);

    await openScript(page, "Scenario", null);
    check("B's Scenario.ts opens with B's text (DW-2.1)",
        (await viewText(page)).includes(B_MARK), (await viewText(page)).slice(0, 120));

    // Dirty variant: type in A, switch, Discard; B's file must stay as seeded.
    await switchTo(page, A, "Spinner", "BoxOffice");
    await openScript(page, "Pickme", "components");
    await page.locator(".monaco-editor textarea").focus();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("// unsaved draft");
    await page.locator(".code-head .dot.unsaved").waitFor({ timeout: 10000 });
    check("the draft marks the buffer dirty (precondition)", await page.locator(".code-head .dot.unsaved").count() === 1);

    await pick(page, B);
    await menu(page, "File", "Open Project");
    await page.locator(".dlg").waitFor({ timeout: 15000 });
    check("the switch asks about the dirty script buffer (DW-2.1)",
        (await dialogTitle(page).innerText()).includes("Discard unsaved"),
        await dialogTitle(page).innerText());
    await dialogButton(page, "Replace").click();
    await page.waitForFunction(
        gone => !(document.querySelector("app-hierarchy")?.innerText ?? "").includes(gone),
        "Spinner", { timeout: 30000 },
    );
    await page.locator(".work").waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
    await showCode(page);
    check("Discard leaves the Code tab empty (DW-2.1)", await empty(page));
    const bDisk = await readDisk(page, B, "scripts/Scenario.ts");
    check("B's file on disk is untouched (DW-2.1)", bDisk === B_SCENARIO, String(bDisk?.slice(0, 60)));

    check("no page errors", noErrors(page), page.logs.join(" | "));
});
