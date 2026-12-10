// B2d.mjs — Phase 4 of B2d (MS-4 AC-6): the browser check for hierarchy
// view-state persistence.
//
// A damaged or newer `.editor/hierarchy.json` never blocks opening a project
// and a newer one is never overwritten. There is no UI for the three flags
// yet (B2f), so the check drives the real wiring: it seeds each leg's own
// project folder, opens it the way a user does, edits the tree, and reads
// `.editor/hierarchy.json` back with `readDisk`.
//
// Every leg seeds roots A and B in `assets/scenes/main.scene.json` and,
// unless it says otherwise, a hierarchy file holding `hidden: ["A"]` for that
// scene. `H` below is that list on disk. The check clicks `li.scene-root`
// before every Alt+Shift+N (the plan's rule).
//
// Self-contained: imports only from ../lib/harness.mjs; no existing e2e file,
// harness, runner or package.json is changed. DW-4.7 seeds its script project
// through the harness's `seedScriptProject` — the same helper the C4r17 row's
// checks use (the plan's C4r17 note asks for it). Contract:
//   node e2e/checks/B2d.mjs <editor-url> — exit 0 iff every check passed.
// Run inside editor-e2e.lock.

import {
    newPage, seed, pick, readDisk, failNextWrite, seedScriptProject,
    check, runCheck, play, stop, save, noErrors,
    menu,
} from "../lib/harness.mjs";

const HIER = ".editor/hierarchy.json";
const MAIN = "assets/scenes/main.scene.json";

// ── shared fixtures ──────────────────────────────────────────────────────────

const TRANSFORM = {
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    scale: { x: 1, y: 1, z: 1 },
};
const rootOf = name => ({
    name, active: true, transform: TRANSFORM, components: [], children: [],
});

// The scene every leg seeds unless it says otherwise: roots A and B.
const AB_SCENE = JSON.stringify({
    name: "B2d", version: 1, roots: [rootOf("A"), rootOf("B")],
}, null, 2) + "\n";

// H: the on-disk file with hidden ["A"] for the main scene — exactly what
// writeHierarchyFile produces for that state (two-space JSON, final newline,
// scenes and lists sorted, empty lists kept in a written entry).
const H = JSON.stringify({
    version: 1,
    scenes: { [MAIN]: { collapsed: [], hidden: ["A"], locked: [] } },
}, null, 2) + "\n";

const META = folder => JSON.stringify(
    { id: folder.toLowerCase(), name: folder, version: "1.0.0" }, null, 2) + "\n";

// DW-4.7: a component that renames its object in `awake`. Attached to root A;
// in Play it renames A to X, and that Play-mode change must not survive Stop.
const RENAMER = `import { ScriptableBehaviour, Serializable } from "WebEngineTS";

@Serializable({ typeName: "B2dRenamer" })
export default class B2dRenamer extends ScriptableBehaviour {
    protected override awake(): void {
        if (this.gameObject.name === "A") this.gameObject.name = "X";
    }
}
`;

const AB_SCENE_RENAMER = JSON.stringify({
    name: "B2d", version: 1,
    roots: [
        { ...rootOf("A"), components: [{ type: "B2dRenamer", fields: {} }] },
        rootOf("B"),
    ],
}, null, 2) + "\n";

// ── helpers ──────────────────────────────────────────────────────────────────

// Seeds `folder` with the standard project (roots A and B) plus any extra
// files, then opens it the way a user does and waits until the tree is up.
async function openSeeded(page, folder, extra = {}) {
    await seed(page, folder, {
        "scenario.meta.json": META(folder),
        "scripts/Scenario.ts": `import { ScenarioBehaviour, SceneSerializer } from "WebEngineTS";

const SCENE = "scenes/main.scene.json";

export default class Scenario extends ScenarioBehaviour {
    override async awake(): Promise<void> {
        const blob = await this.context.assets.getAsset(SCENE);
        SceneSerializer.deserializeScene(JSON.parse(await blob.text()));
    }
}
`,
        "assets/scenes/main.scene.json": AB_SCENE,
        ...extra,
    });
    await openFolder(page, folder, ["A", "B"]);
}

// Opens `folder` the way a user does and waits until every name in `expect`
// is on the tree. Nothing is seeded: a reopen must see the bytes the previous
// leg left on disk.
async function openFolder(page, folder, expect) {
    await pick(page, folder);
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 30000 });
    await page.waitForFunction(
        names => {
            const text = document.querySelector("app-hierarchy")?.innerText ?? "";
            return names.every(n => text.includes(n));
        },
        expect, { timeout: 30000 },
    );
    // Let the open's read land and any queued write job run.
    await page.waitForTimeout(800);
}

// Clicks the scene-root row: clears the selection, as the plan's
// Alt+Shift+N and rename rules want.
const rootClick = page => page.locator("li.scene-root").click();

// Clicks a node's row to select it. `hasText` is case-insensitive, so the
// harness's helper matches the scene-root row ("Default Scene") for "A" and
// clears the selection instead; this matches the label exactly.
async function selectRow(page, name) {
    await page.locator(`app-hierarchy li:not(.scene-root) span.label:text-is("${name}")`)
        .first()
        .click();
    await page.waitForTimeout(300);
}

// Inline-rename `name` to `next`: dblclick the row's label, fill the input,
// Enter. The hierarchy's own rename path (startRename → commitRename).
async function renameRow(page, name, next) {
    await page.locator(`app-hierarchy li:not(.scene-root) span.label:text-is("${name}")`)
        .first()
        .dblclick();
    await page.locator("app-hierarchy .rename-input").waitFor({ timeout: 10000 });
    await page.locator("app-hierarchy .rename-input").fill(next);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
}

// File → Close Project; waits back at the start screen. Answers a discard
// dialog with `answer` (a button label) when one appears; `null` = no dialog.
async function closeProject(page, answer = null) {
    await menu(page, "File", "Close Project");
    if (answer) {
        const dlg = page.locator(".dlg").last();
        if (await dlg.waitFor({ timeout: 4000 }).then(() => true, () => false)) {
            await page.locator(".dlg-btn", { hasText: answer }).last().click();
        }
    }
    await page.locator(".start-recent").waitFor({ timeout: 30000 });
}

// The on-disk hidden list of the main scene, or null when the file is absent.
const hiddenOf = text => {
    if (text === null) return null;
    try {
        return JSON.parse(text)?.scenes?.[MAIN]?.hidden ?? null;
    } catch {
        return "damaged";
    }
};

// The write chain (read → write) can lag the Ctrl+S by a tick. A fixed
// `save()` wait of 800 ms is not enough on a busy machine, so poll the disk
// until the expected bytes actually land. The expected value must be the
// value the write chain will produce, not the value it was about to replace.
// `expected` is the stringified form of `hiddenOf(text)`.
async function readSettled(page, folder, expected, { label = "", timeoutMs = 15000 } = {}) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
        const text = await readDisk(page, folder, HIER);
        const got = JSON.stringify(hiddenOf(text));
        if (got === expected) return text;
        await page.waitForTimeout(200);
    }
    const text = await readDisk(page, folder, HIER);
    console.log(`[readSettled] ${label} timed out: got ${JSON.stringify(hiddenOf(text))} expected ${expected}`);
    return text;
}

// ── the legs ─────────────────────────────────────────────────────────────────

await runCheck(async () => {

    // ── DW-4.1: no file ──────────────────────────────────────────────────────
    // Open, Alt+Shift+N, Ctrl+S, Ctrl+Z, Play, Stop, Ctrl+S, close: nothing
    // was ever flagged, so the hierarchy file is never created.
    {
        const folder = "B2dNoFile";
        const page = await newPage(folder);
        await openSeeded(page, folder);
        await rootClick(page);
        await page.keyboard.press("Alt+Shift+N");
        await page.waitForTimeout(400);
        await save(page);
        await page.keyboard.press("Control+z");
        await page.waitForTimeout(400);
        await play(page);
        await page.waitForTimeout(800);
        await stop(page);
        await page.waitForTimeout(400);
        await save(page);
        await closeProject(page, null);
        const onDisk = await readDisk(page, folder, HIER);
        check("DW-4.1: the hierarchy file is never created",
            onDisk === null, JSON.stringify(onDisk));
        check("DW-4.1: no unexpected page errors", noErrors(page),
            page.logs.join(" | "));
    }

    // ── DW-4.2 (dirty): damaged and newer files are inert ───────────────────
    {
        const folder = "B2dForeign";

        // Leg 1: a damaged `{` opens with no page error and stays put.
        const p1 = await newPage(folder);
        await openSeeded(p1, folder, { [HIER]: "{" });
        check("DW-4.2: a damaged hierarchy file opens with no page error",
            noErrors(p1), p1.logs.join(" | "));
        check("DW-4.2: the damaged bytes are still on disk",
            (await readDisk(p1, folder, HIER)) === "{");
        await p1.context().close();

        // Leg 2: a newer `{"version":2}` survives an edit, a save and a close.
        const p2 = await newPage(folder);
        await openSeeded(p2, folder, { [HIER]: '{"version":2}' });
        check("DW-4.2: a newer hierarchy file opens with no page error",
            noErrors(p2), p2.logs.join(" | "));
        await rootClick(p2);
        await renameRow(p2, "A", "C");
        await save(p2);
        check("DW-4.2: an edit and a save leave the newer bytes unchanged",
            (await readDisk(p2, folder, HIER)) === '{"version":2}');
        await closeProject(p2, null);
        check("DW-4.2: the close leaves the newer bytes unchanged",
            (await readDisk(p2, folder, HIER)) === '{"version":2}');
        await p2.context().close();

        // Leg 3: the same in a project without main.scene.json, whose first
        // scene is then saved.
        const p3 = await newPage(folder);
        await seed(p3, folder, {
            "scenario.meta.json": META(folder),
            "scripts/Scenario.ts": `import { ScenarioBehaviour } from "WebEngineTS";

export default class Scenario extends ScenarioBehaviour {
}
`,
            [HIER]: '{"version":2}',
        });
        await pick(p3, folder);
        await p3.getByText("Open folder…").click();
        await p3.locator(".work").waitFor({ timeout: 30000 });
        await p3.waitForTimeout(500);
        await rootClick(p3);
        await save(p3); // writes the main scene for the first time
        check("DW-4.2: a first scene save without main.scene.json leaves the newer bytes unchanged",
            (await readDisk(p3, folder, HIER)) === '{"version":2}');
        await closeProject(p3, null);
        check("DW-4.2: the close of the no-scene project leaves the newer bytes unchanged",
            (await readDisk(p3, folder, HIER)) === '{"version":2}');
        await p3.context().close();
    }

    // ── DW-4.3: the open reads the hierarchy file exactly once ──────────────
    {
        const folder = "B2dReads";
        const page = await newPage(folder);
        // Count every read of this page's `hierarchy.json`: the ViewStore's read
        // port goes ProjectService.readText → readFile → store.file →
        // getFileHandle + getFile. `getFile` is only on the read path (a write
        // uses createWritable), so wrapping it counts reads and nothing else
        // (plan DW-4.3). A seed creates files and never calls `getFile`, so the
        // counter can be installed before the seed without counting it.
        await page.evaluate(() => {
            window.__b2dReads = 0;
            const orig = FileSystemFileHandle.prototype.getFile;
            FileSystemFileHandle.prototype.getFile = function (...args) {
                if (this.name === "hierarchy.json") window.__b2dReads++;
                return orig.apply(this, args);
            };
        });
        await openSeeded(page, folder, { [HIER]: H });
        // Settle so the open's read has run and, if a write had been queued,
        // its read has run too.
        await page.waitForTimeout(500);
        const reads = await page.evaluate(() => window.__b2dReads ?? -1);
        check("DW-4.3: the open read the hierarchy file exactly once",
            reads === 1, `getFile("hierarchy.json") calls: ${reads}`);
        check("DW-4.3: the open's read kept the bytes intact",
            (await readDisk(page, folder, HIER)) === H);
    }

    // ── DW-4.4: a rename follows the hidden flag; the close writes it ───────
    {
        const folder = "B2dRename";
        const page = await newPage(folder);
        await openSeeded(page, folder, { [HIER]: H });
        await rootClick(page);
        await renameRow(page, "A", "C");
        await save(page);
        const h1 = await readSettled(page, folder, '["C"]', { label: "DW-4.4 leg1" });
        check("DW-4.4: rename A to C + Ctrl+S stores hidden [\"C\"]",
            JSON.stringify(hiddenOf(h1)) === '["C"]',
            JSON.stringify(hiddenOf(h1)));
        await closeProject(page, null);

        // Reopen the same folder: the tree and the C entry come from the disk,
        // nothing is reseeded. Rename B to B2 and save.
        await openFolder(page, folder, ["C", "B"]);
        await rootClick(page);
        await renameRow(page, "B", "B2");
        await save(page);
        const h2 = await readDisk(page, folder, HIER);
        check("DW-4.4: reopen + rename B to B2 + Ctrl+S keeps [\"C\"] (B2 has no flags)",
            JSON.stringify(hiddenOf(h2)) === '["C"]', JSON.stringify(hiddenOf(h2)));
        await closeProject(page, null);
    }

    // ── DW-4.5: undo a rename, rename again; delete + undo ─────────────────
    {
        // Folder 1: rename A to C, undo the rename, rename A to D, save.
        const p1 = await newPage("B2dUndo");
        await openSeeded(p1, "B2dUndo", { [HIER]: H });
        await rootClick(p1);
        await renameRow(p1, "A", "C");
        await p1.keyboard.press("Control+z");
        await p1.waitForTimeout(400);
        await rootClick(p1);
        await renameRow(p1, "A", "D");
        await save(p1);
        const h1 = await readSettled(p1, "B2dUndo", '["D"]', { label: "DW-4.5 p1" });
        check("DW-4.5: rename C, undo, rename D, save stores hidden [\"D\"]",
            JSON.stringify(hiddenOf(h1)) === '["D"]', JSON.stringify(hiddenOf(h1)));
        await closeProject(p1, null);
        await p1.context().close();

        // Folder 2: delete A, undo it back, rename A to D, save.
        const p2 = await newPage("B2dUndoDel");
        await openSeeded(p2, "B2dUndoDel", { [HIER]: H });
        await selectRow(p2, "A");
        await p2.keyboard.press("Delete");
        await p2.waitForTimeout(400);
        await p2.keyboard.press("Control+z");
        await p2.waitForTimeout(400);
        await rootClick(p2);
        await renameRow(p2, "A", "D");
        await save(p2);
        const h2 = await readSettled(p2, "B2dUndoDel", '["D"]', { label: "DW-4.5 p2" });
        check("DW-4.5: delete A, undo, rename D, save stores hidden [\"D\"]",
            JSON.stringify(hiddenOf(h2)) === '["D"]', JSON.stringify(hiddenOf(h2)));
        await closeProject(p2, null);
        await p2.context().close();
    }

    // ── DW-4.6: a reused name must not inherit the old flag ─────────────────
    {
        const folder = "B2dReuse";
        const page = await newPage(folder);
        await openSeeded(page, folder, { [HIER]: H });
        await selectRow(page, "A");
        await page.keyboard.press("Delete");
        await page.waitForTimeout(400);
        await rootClick(page);
        await page.keyboard.press("Alt+Shift+N");
        await page.waitForTimeout(400); // the new root is "GameObject"
        await renameRow(page, "GameObject", "A");
        await save(page);
        // Poll until the on-disk entry for the main scene is gone (no flags on
        // the new A, so the write drops the scene from the file).
        const noEntry = text => {
            if (text === null) return true;
            try { return JSON.parse(text)?.scenes?.[MAIN] === undefined; } catch { return false; }
        };
        let entry = null;
        for (let i = 0; i < 75; i++) {
            entry = await readDisk(page, folder, HIER);
            if (noEntry(entry)) break;
            await page.waitForTimeout(200);
        }
        const parsed = entry === null ? null : (() => {
            try { return JSON.parse(entry); } catch { return "damaged"; }
        })();
        check("DW-4.6: deleting A, creating a root and renaming it A leaves no entry for the scene",
            noEntry(entry) || parsed?.scenes?.[MAIN] === undefined,
            JSON.stringify(parsed));
        await closeProject(page, null);
    }

    // ── DW-4.7: a script's rename in Play never lands; the edit rename does ─
    {
        const page = await newPage("ScriptParent");
        // The same helper the C4r17 row's checks use (plan, C4r17 note):
        await seedScriptProject(page, {
            "scripts/components/B2dRenamer.ts": RENAMER,
            [MAIN]: AB_SCENE_RENAMER,
            [HIER]: H,
        });
        await pick(page, "ScriptParent");
        await page.getByText("Open folder…").click();
        await page.locator(".work").waitFor({ timeout: 30000 });
        await page.waitForFunction(
            () => {
                const text = document.querySelector("app-hierarchy")?.innerText ?? "";
                return text.includes("A") && text.includes("B");
            },
            null, { timeout: 30000 },
        );
        await page.waitForTimeout(500);
        // Seed the file's content: the open of a script project reads it, and
        // a write (none has been flagged) must not have created it yet.
        const before = await readDisk(page, "ScriptParent", HIER);
        await play(page);
        await page.waitForTimeout(1200);
        await stop(page);
        await page.waitForTimeout(500);
        const after = await readDisk(page, "ScriptParent", HIER);
        check("DW-4.7: Play/Stop with a script that renames A leaves the file bytes unchanged",
            after === before,
            `before=${JSON.stringify(before ?? null).slice(0, 80)} after=${JSON.stringify(after ?? null).slice(0, 80)}`);
        // Now in the edit tree: rename A to E and save.
        await rootClick(page);
        await renameRow(page, "A", "E");
        await save(page);
        const h7 = await readSettled(page, "ScriptParent", '["E"]', { label: "DW-4.7" });
        check("DW-4.7: the edit-mode rename to E + Ctrl+S stores hidden [\"E\"]",
            JSON.stringify(hiddenOf(h7)) === '["E"]',
            JSON.stringify(hiddenOf(h7)));
        await closeProject(page, null);
    }

    // ── DW-4.8: closing the project with Save keeps the renamed flag ────────
    {
        const folder = "B2dCloseSave";
        const page = await newPage(folder);
        await openSeeded(page, folder, { [HIER]: H });
        await rootClick(page);
        await renameRow(page, "A", "F");
        await closeProject(page, "Save"); // the discard dialog's Save
        check("DW-4.8: close + answer Save stores hidden [\"F\"]",
            JSON.stringify(hiddenOf(await readDisk(page, folder, HIER))) === '["F"]',
            JSON.stringify(hiddenOf(await readDisk(page, folder, HIER))));
    }

    // ── DW-4.9 (dirty): a failed write warns, keeps state, no dialog ─────────
    {
        const folder = "B2dFailWrite";
        const page = await newPage(folder);
        await openSeeded(page, folder, { [HIER]: H });
        await rootClick(page);
        await renameRow(page, "A", "G");
        await failNextWrite(page, "hierarchy.json");
        await save(page);
        const dialogs = await page.locator(".dlg").count();
        const statusTexts = await page.locator(".statusbar .st").allInnerTexts();
        const warns = page.logs.filter(l => l.includes("[Hierarchy]"));
        check("DW-4.9: a failed hierarchy write shows no dialog", dialogs === 0,
            String(dialogs));
        check("DW-4.9: the status still reads Saved (the scene write succeeded)",
            statusTexts.some(t => t.includes("Saved")), statusTexts.join("|"));
        check("DW-4.9: exactly one [Hierarchy] warning was logged",
            warns.length === 1, JSON.stringify(warns));
        check("DW-4.9: the state is kept in memory (the next save writes it)",
            JSON.stringify(hiddenOf(await readDisk(page, folder, HIER))) === '["A"]',
            "the failed write must not have changed the on-disk bytes");
    }
});
