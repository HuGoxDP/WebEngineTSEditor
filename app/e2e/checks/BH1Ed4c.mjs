// BH1Ed4c.mjs — AC-34 (3): creating 11 browser projects evicts nothing that is
// a browser project (none are orphaned), and DW-3.2/DW-3.3: removing a
// browser project asks first and deletes the OPFS folder; the tree root row
// shows the project's *name*, not its folder id (a UUID).
//
//   DW-3.1 — create 11 browser projects through the wizard; the recents list
//            on the start screen lists all 11 (browser rows are never evicted
//            by count), and all 11 are still folders under projects/ in OPFS.
//   DW-3.2 — removing one asks a danger confirm: Cancel keeps the row (and the
//            folder), Accept removes the row and the OPFS folder.
//   DW-3.3 — the panel's tree root row is the project's *display* name (what the
//            wizard gave it), not its OPFS folder id (a UUID the wizard mints).
//
// Self-contained: imports only from ../lib/harness.mjs.
// Contract: node e2e/checks/BH1Ed4c.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, check, runCheck, noErrors, SCENARIO_ENTRY,
    opfsEntries, shot,
} from "../lib/harness.mjs";

// 11 projects: one more than the MAX_RECENTS limit of 10, so an evicting bug
// would drop the oldest. All are browser projects, which must all survive.
const N = 11;
const NAMES = Array.from({ length: N }, (_, i) => `Proj${i + 1}`);
// The display name of the project removed through the confirm in DW-3.2.
const REMOVED = NAMES[N - 2]; // "Proj10"

const startCreate = page => page.locator(".start-action.primary").click();

// One pass through the three-step new-project wizard, ending in the browser store.
//   step 1: identity (name)   → Next
//   step 2: template (Empty)  → Next
//   step 3: location (browser) → Create project
async function createBrowserProject(page, name) {
    await startCreate(page);
    await page.locator("app-new-project-dialog").waitFor({ timeout: 15000 });
    // Step 1: what it is. The id follows the name (slugified), so only the name is typed.
    await page.locator("#wiz-name").fill(name);
    await page.locator("button.dlg-btn.primary", { hasText: "Next" }).click();
    // Step 2: what to start from — the empty scene.
    await page.locator(".wiz-card[role='radio']", { hasText: "Empty scene" }).click();
    await page.locator("button.dlg-btn.primary", { hasText: "Next" }).click();
    // Step 3: where to keep it — the browser's own store (the card's text uses a
    // curly apostrophe), then create.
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

// Resolve a recent project's OPFS folder id (a UUID) from its display name. The
// recents live in the editor's IndexedDB (wets-editor / "recents"), keyed by id;
// a browser row's id is the OPFS folder name. Read it without relying on the
// app's in-memory service.
const opfsIdFor = async (page, name) =>
    page.evaluate(async n => {
        const db = await new Promise((res, rej) => {
            const req = indexedDB.open("wets-editor", 2);
            req.onupgradeneeded = () => {
                if (!req.result.objectStoreNames.contains("recents"))
                    req.result.createObjectStore("recents", { keyPath: "id" });
            };
            req.onsuccess = () => res(req.result);
            req.onerror = () => rej(req.error);
        });
        const rows = await new Promise((res, rej) => {
            const tx = db.transaction("recents", "readonly");
            const r = tx.objectStore("recents").getAll();
            r.onsuccess = () => res(r.result);
            r.onerror = () => rej(r.error);
        });
        db.close();
        const match = rows.find(r => r.name === n);
        return match ? match.id : null;
    }, name);

// Whether `projects/<id>` exists in OPFS, without creating it.
const opfsHas = async (page, id) =>
    page.evaluate(async i => {
        if (!i) return false;
        try {
            const opfs = await navigator.storage.getDirectory();
            const projects = await opfs.getDirectoryHandle("projects");
            await projects.getDirectoryHandle(i);
            return true;
        } catch { return false; }
    }, id);

// The panel's tree root row is the first `.folder` under the PROJECT section —
// its label is the project's display name once AC-34 holds, or the store's
// folder id (a UUID) when it does not.
const treeRootLabel = page =>
    page.locator(".proj .folders .folder").first().locator("span").first();

await runCheck(async () => {
    const page = await newPage("BH1Ed4c", { probe: true });
    await seed(page, "BH1Ed4c", {
        "scenario.meta.json": JSON.stringify(
            { id: "bh1-ed4-c", name: "BH1Ed4c", version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": JSON.stringify({
            name: "BH1Ed4c", version: 1, roots: [],
        }, null, 2) + "\n",
    });
    // Reach the start screen: open a scratch folder and close it (the recents
    // list is shown there, and it is what the check exercises).
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 90000 });
    await page.locator(".menubar-item", { hasText: "File" }).click();
    await page.locator(".ctx-item", { hasText: "Close Project" }).click();
    await page.locator(".start-recent").waitFor({ timeout: 30000 });

    // ── DW-3.1: create 11 browser projects; all 11 are remembered, none orphaned ──
    for (const name of NAMES) await createBrowserProject(page, name);

    let listed = await recentNames(page);
    check("DW-3.1 all 11 browser projects are listed in recents",
        listed.length === N && NAMES.every(n => listed.includes(n)),
        `listed ${listed.length}: ${JSON.stringify(listed)}`);

    // Every browser project must still have a live folder in OPFS — eviction by
    // count dropped none of them (a browser row is the author's only copy).
    const folders = await opfsEntries(page, "projects");
    check("DW-3.1 all 11 projects have live folders in the OPFS store",
        folders.length === N,
        `OPFS projects/ = ${JSON.stringify(folders)}`);

    // ── DW-3.2: removing a browser project asks first, then deletes the folder ──
    const removedId = await opfsIdFor(page, REMOVED);
    const before = await opfsHas(page, removedId);
    check("the to-be-removed project's OPFS folder exists before removal",
        before === true, `id=${removedId} exists=${before}`);

    const removedRow = page.locator(".start-recent .recent", { has: page.locator(".rname", { hasText: new RegExp(`^${REMOVED}$`) }) }).first();
    // The forget button is visibility:hidden until the row is hovered (styles.css),
    // so hover the row to reveal it before clicking.
    await removedRow.hover();
    await removedRow.locator("button.rforget").click();
    // The danger confirm: title names the project, the confirm button is "Remove".
    const confirmTitle = page.locator(".dlg-title").last();
    await confirmTitle.waitFor({ timeout: 10000 });
    check("DW-3.2 removing a browser project shows a confirm",
        (await confirmTitle.textContent())?.includes(REMOVED) === true,
        `confirm title "${(await confirmTitle.textContent())?.trim()}"`);

    // Cancel: the row and the folder survive.
    await page.locator(".dlg-btn", { hasText: "Cancel" }).click();
    await page.waitForTimeout(200);
    check("DW-3.2 declining keeps the project in the list",
        (await recentNames(page)).includes(REMOVED), JSON.stringify(await recentNames(page)));
    check("DW-3.2 declining keeps the OPFS folder",
        (await opfsHas(page, removedId)) === true, "folder missing after decline");

    // Accept: the row and the folder are both gone.
    await removedRow.hover();
    await removedRow.locator("button.rforget").click();
    await page.locator(".dlg-btn", { hasText: "Remove" }).click();
    await page.waitForTimeout(300);
    check("DW-3.2 accepting removes the project from the list",
        !(await recentNames(page)).includes(REMOVED), JSON.stringify(await recentNames(page)));
    check("DW-3.2 accepting deletes the OPFS folder",
        (await opfsHas(page, removedId)) === false, "folder still present after accept");

    // ── DW-3.3: the panel's tree root row is the project name, not a UUID folder id ──
    // Reopen a browser project; the panel's tree root row shows its display name.
    const openRow = NAMES[0]; // "Proj1"
    const idbRows = await page.evaluate(async () => {
        const db = await new Promise((res, rej) => {
            const req = indexedDB.open("wets-editor", 2);
            req.onsuccess = () => res(req.result);
            req.onerror = () => rej(req.error);
        });
        const rows = await new Promise((res, rej) => {
            const tx = db.transaction("recents", "readonly");
            const r = tx.objectStore("recents").getAll();
            r.onsuccess = () => res(r.result);
            r.onerror = () => rej(r.error);
        });
        db.close();
        return rows.map(r => ({ id: r.id, name: r.name, kind: r.kind }));
    });
    console.log("IDB-RECENTS", JSON.stringify(idbRows.map(r => r.name)));
    // hasText is a substring match, so "Proj1" would also match "Proj11"; anchor
    // the row's rname to the exact display name.
    await page.locator(".start-recent .recent", { has: page.locator(".rname", { hasText: new RegExp(`^${openRow}$`) }) }).first().click();
    await page.locator(".work").waitFor({ timeout: 90000 });
    // The panel's tree is the active view; wait for the PROJECT section's rows,
    // then read the root row (the first .folder, path '', depth 0).
    await page.locator(".proj .folders .folder").first().waitFor({ timeout: 30000 });
    await page.waitForTimeout(500);
    const dbg = await page.evaluate(() => {
        const rows = [...document.querySelectorAll(".proj .folders .folder")];
        // The row's own label is the *direct-child* <span>; the icon's inner
        // span (class="wets-icon") holds the SVG, not the folder name.
        return rows.map(r => ({
            name: [...r.children].find(el => el.tagName === "SPAN" && !el.className.includes("wets-icon"))?.textContent?.trim(),
            cls: r.className,
        }));
    });
    console.log("TREE-DBG", JSON.stringify(dbg));
    const rootLabel = dbg[0]?.name ?? "";
    check("DW-3.3 the tree's root row shows the project's display name",
        rootLabel === openRow,
        `root label "${rootLabel}" expected "${openRow}"`);
    check("DW-3.3 the root row is not a UUID folder id",
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rootLabel ?? ""),
        `root label looked like a UUID: "${rootLabel}"`);

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors", noErrors(page), page.logs.join(" | "));
});
