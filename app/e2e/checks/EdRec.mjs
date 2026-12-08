// EdRec.mjs — MS-4 AC-17: the start screen's recent list.
//
//   AC-17 — browser and disk projects are listed together, newest `openedAt`
//           first; opening an 11th browser project leaves at most 10 browser
//           entries (browser recents are evicted beyond MAX_RECENTS = 10, like
//           disk ones); forgetting one removes only it.
//
// The check mixes kinds: one disk project (the instrumented folder picker) is
// opened first, then browser projects are created through the wizard. The disk
// rows are the oldest as the run goes on, so a list that keeps every browser
// row would grow past 10 and fail the second item.
//
// Self-contained: imports only from ../lib/harness.mjs.
// Contract: node e2e/checks/EdRec.mjs <editor-url> — exit 0 iff every check passed.

import { newPage, seed, check, runCheck, noErrors, SCENARIO_ENTRY } from "../lib/harness.mjs";

const MAX_RECENTS = 10;
const N = 11; // one more browser project than the list can keep
const DISK = "EdRecDisk";
const BROWSER = Array.from({ length: N }, (_, i) => `EdRec${i + 1}`);

const startCreate = page => page.locator(".start-action.primary").click();

// One pass through the three-step new-project wizard, ending in the browser store.
async function createBrowserProject(page, name) {
    await startCreate(page);
    await page.locator("app-new-project-dialog").waitFor({ timeout: 15000 });
    await page.locator("#wiz-name").fill(name);
    await page.locator("button.dlg-btn.primary", { hasText: "Next" }).click();
    await page.locator(".wiz-card[role='radio']", { hasText: "Empty scene" }).click();
    await page.locator("button.dlg-btn.primary", { hasText: "Next" }).click();
    await page.locator(".wiz-card", { hasText: "The browser\u2019s own storage" }).click();
    await page.locator("button.dlg-btn.primary", { hasText: "Create project" }).click();
    await page.locator(".work").waitFor({ timeout: 90000 });
    // Back to the start screen (the recents list) before the next creation.
    await page.locator(".menubar-item", { hasText: "File" }).click();
    await page.locator(".ctx-item", { hasText: "Close Project" }).click();
    await page.locator(".start-recent").waitFor({ timeout: 30000 });
}

const recents = page => page.locator(".start-recent .recent");
const recentNames = async page =>
    (await recents(page).locator(".rname").allTextContents());

await runCheck(async () => {
    const page = await newPage(DISK);
    await seed(page, DISK, {
        "scenario.meta.json": JSON.stringify({ id: "ed-rec-disk", name: DISK, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": JSON.stringify({ name: DISK, version: 1, roots: [] }, null, 2) + "\n",
    });
    // The disk project is the first (oldest) recent.
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 90000 });
    await page.locator(".menubar-item", { hasText: "File" }).click();
    await page.locator(".ctx-item", { hasText: "Close Project" }).click();
    await page.locator(".start-recent").waitFor({ timeout: 30000 });

    let listed = await recentNames(page);
    check("AC-17 the disk project is remembered",
        listed.join(",") === DISK, JSON.stringify(listed));

    // Three browser projects, newest first: the list must hold both kinds in
    // one order, not a disk block followed by a browser block.
    for (const name of BROWSER.slice(0, 3)) await createBrowserProject(page, name);
    listed = await recentNames(page);
    const mixed = [...BROWSER.slice(0, 3)].reverse().concat(DISK).join(",");
    check("AC-17 browser and disk rows are one list, newest openedAt first",
        listed.join(",") === mixed,
        `listed ${JSON.stringify(listed)}, expected ${mixed}`);

    // Create up to the 11th browser project.
    for (const name of BROWSER.slice(3)) await createBrowserProject(page, name);
    const capped = await recentNames(page);
    const browserRows = capped.filter(n => n !== DISK);
    check("AC-17 an 11th browser project leaves at most 10 browser entries",
        browserRows.length <= MAX_RECENTS,
        `browser rows ${browserRows.length}: ${JSON.stringify(capped)}`);
    check("AC-17 the list itself is capped at MAX_RECENTS",
        capped.length === MAX_RECENTS,
        `listed ${capped.length}: ${JSON.stringify(capped)}`);
    check("AC-17 eviction drops the oldest rows, of either kind",
        capped.join(",") === BROWSER.slice(1).reverse().join(","),
        `listed ${JSON.stringify(capped)}`);

    // Forgetting one removes only it. Browser recents still ask a danger confirm.
    const removed = BROWSER[4]; // "EdRec5"
    const row = recents(page)
        .filter({ has: page.locator(".rname", { hasText: new RegExp(`^${removed}$`) }) })
        .first();
    await row.hover();
    await row.locator("button.rforget").click();
    await page.locator(".dlg-title").last().waitFor({ timeout: 10000 });
    await page.locator(".dlg-btn", { hasText: "Remove" }).click();
    await page.waitForTimeout(400);

    const after = await recentNames(page);
    const expected = BROWSER.slice(1).reverse().filter(n => n !== removed);
    check("AC-17 forgetting one removes only it",
        after.join(",") === expected.join(","),
        `before ${JSON.stringify(capped)} after ${JSON.stringify(after)}`);
    check("AC-17 the other rows keep their order",
        after.length === capped.length - 1 && after.every((n, i) => n === expected[i]),
        `after ${JSON.stringify(after)}`);

    check("no unexpected page errors", noErrors(page), page.logs.join(" | "));
});
