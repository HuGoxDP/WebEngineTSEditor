// BH1Ed4b.mjs — AC-34 (2): snap preferences persist across a reload and a
// Reset in Preferences returns to the defaults.
//
// `SettingsService._apply()` must mirror every loaded setting onto its signals.
// `_load()` reads `rotateSnap`/`scaleSnap` from `wets:settings:v1` but `_apply`
// used to skip them, so a reload restored the *defaults* instead of the
// person's saved values. This check:
//   DW-2.1 — seeds rotateSnap=30 / scaleSnap=0.5, reloads, and the fields read
//            back 30 and 0.5 (the persisted values, not the 15 / 0.1 defaults);
//   DW-2.2 — clicks Reset in Preferences and the fields fall back to 15 / 0.1.
//
// Self-contained: imports only from ../lib/harness.mjs.
// Contract: node e2e/checks/BH1Ed4b.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, check, runCheck, noErrors, SCENARIO_ENTRY,
} from "../lib/harness.mjs";

const FOLDER = "BH1Ed4b";

const empty = name => ({
    name, active: true,
    transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } },
    components: [], children: [],
});

const SCENE = JSON.stringify({
    name: FOLDER, version: 1, roots: [empty("PersistCube")],
}, null, 2) + "\n";

// The persisted values the check asserts round-trip; distinct from the
// defaults (15 / 0.1) so a pass is only possible if _apply mirrored them.
const SAVED = { language: "en", theme: "dark", density: "compact", gridSnap: 1,
    rotateSnap: 30, scaleSnap: 0.5, flySpeed: 5, gridSize: 1, autosave: true, confirmDelete: true };

const fieldValue = async (page, id) => Number(await page.locator(`#${id}`).inputValue());

await runCheck(async () => {
    const page = await newPage(FOLDER, { settings: SAVED, probe: true });
    await seed(page, FOLDER, {
        "scenario.meta.json": JSON.stringify(
            { id: "bh1-ed4-b", name: FOLDER, version: "1.0.0" }, null, 2) + "\n",
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": SCENE,
    });
    await page.getByText("Open folder…").click();
    await page.locator(".work").waitFor({ timeout: 90000 });

    const openPrefs = async () => {
        await page.locator("button.gear").click();
        await page.locator("app-settings-dialog").waitFor({ timeout: 15000 });
        // The snap fields live on the Editor tab.
        await page.locator("button.prefs-tab", { hasText: "Editor" }).click();
        await page.waitForTimeout(150);
    };

    // ── DW-2.1: reload restores the saved snap values, not the defaults ──
    await openPrefs();
    check("DW-2.1 rotate step reads back the saved 30",
        (await fieldValue(page, "prefs-rsnap")) === 30,
        String(await fieldValue(page, "prefs-rsnap")));
    check("DW-2.1 scale step reads back the saved 0.5",
        (await fieldValue(page, "prefs-ssnap")) === 0.5,
        String(await fieldValue(page, "prefs-ssnap")));

    // Close (Done) — the settings persist to localStorage through the effect.
    await page.locator("app-settings-dialog .dlg-btn.primary").click();
    await page.waitForTimeout(200);

    // ── DW-2.2: Reset returns the snap values to the defaults ──
    await openPrefs();
    await page.locator("app-settings-dialog .dlg-btn", { hasText: "Reset" }).click();
    await page.waitForTimeout(200);
    check("DW-2.2 Reset restores the default rotate step 15",
        (await fieldValue(page, "prefs-rsnap")) === 15,
        String(await fieldValue(page, "prefs-rsnap")));
    check("DW-2.2 Reset restores the default scale step 0.1",
        (await fieldValue(page, "prefs-ssnap")) === 0.1,
        String(await fieldValue(page, "prefs-ssnap")));

    check("no native dialogs were used", page.nativeDialogs === 0, String(page.nativeDialogs));
    check("no unexpected page errors", noErrors(page), page.logs.join(" | "));
});
