// C4r11.mjs — pins the fresh script registry per project (AC-14, AC-16).
//
// Project A ships a script class `Enemy`; project B has a saved scene with an
// `Enemy` component but no `Enemy.ts`. After A -> B, `Enemy` must be gone from
// the registry: the probe sees no class, the inspector shows the Missing script
// section with the saved `hp` 7, a save keeps that data, and Add Component does
// not offer `Enemy` again. Closing the project and reopening A must bring
// `Enemy` back, with the built-ins still addable.
//
// Self-contained: imports only from ../lib/harness.mjs; no existing e2e file,
// harness, runner or package.json is changed. Contract:
//   node e2e/checks/C4r11.mjs <editor-url> — exit 0 iff every check passed.

import {
    newPage, seed, pick, menu, save, selectInHierarchy, check, runCheck,
    meta, sceneWith, oneRoot, readDisk, SCENARIO_ENTRY,
} from "../lib/harness.mjs";

const A = "C4r11A";
const B = "C4r11B";

const ENEMY = `import { ScriptableBehaviour, Serializable, SerializedField } from "WebEngineTS";

@Serializable({ typeName: "Enemy" })
export default class Enemy extends ScriptableBehaviour {
    @SerializedField() public speed = 3;
}
`;

// B's scene names a class the project does not have: the engine keeps the saved
// data on a placeholder, which the inspector must show as missing.
const B_SCENE = JSON.stringify({
    name: "Seeded",
    version: 1,
    roots: [{ ...oneRoot("EnemyHolder"), components: [{ type: "Enemy", fields: { hp: 7 } }] }],
}, null, 2) + "\n";

const openFirst = async (page, folder, rootName) => {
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

const classSeen = (page, name, seen) => page.waitForFunction(
    ([n, want]) => (window.__wetsProbe?.scriptClass(n) !== null) === want,
    [name, seen], { timeout: 30000 },
).then(() => true, () => false);

const offered = async (page, text) => {
    await page.locator(".insp-body .add-comp").first().click();
    await page.waitForTimeout(300);
    await page.locator(".add-menu input").fill(text.toLowerCase());
    await page.waitForTimeout(300);
    const n = await page.locator(".add-list li", { hasText: text }).count();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    return n;
};

await runCheck(async () => {
    const page = await newPage(A, { probe: true });
    await seed(page, A, {
        "scenario.meta.json": meta(A.toLowerCase(), A),
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "scripts/Enemy.ts": ENEMY,
        "assets/scenes/main.scene.json": sceneWith("Spinner"),
    });
    await seed(page, B, {
        "scenario.meta.json": meta(B.toLowerCase(), B),
        "scripts/Scenario.ts": SCENARIO_ENTRY,
        "assets/scenes/main.scene.json": B_SCENE,
    });

    await openFirst(page, A, "Spinner");
    check("A's Enemy script is loaded (DW-2.2 precondition)", await classSeen(page, "Enemy", true));
    await selectInHierarchy(page, "Spinner");
    await page.waitForTimeout(400);
    check("A offers Enemy in Add Component", await offered(page, "Enemy") === 1);

    // A -> B: the script registry must not carry A's class into B.
    await switchTo(page, B, "EnemyHolder", "Spinner");
    check("after the switch Enemy is not in the registry (AC-14)", await classSeen(page, "Enemy", false));

    await selectInHierarchy(page, "EnemyHolder");
    await page.waitForTimeout(400);
    const missingTag = await page.locator(".insp-body .comp .missing-tag").count();
    check("B's object shows the Missing script section (DW-2.2)", missingTag === 1, String(missingTag));
    const missingFields = await page.locator(".insp-body .comp .missing-fields").innerText().catch(() => "");
    check("the missing section keeps the saved hp 7 (DW-2.2)",
        /\bhp\b/.test(missingFields) && /\b7\b/.test(missingFields), missingFields);
    check("Add Component in B does not list Enemy (AC-16)", await offered(page, "Enemy") === 0);

    // A save must write the placeholder's data back unchanged.
    await save(page);
    await page.waitForTimeout(600);
    const disk = await readDisk(page, B, "assets/scenes/main.scene.json");
    const data = (() => { try { return JSON.parse(disk); } catch { return null; } })();
    const comp = data?.roots?.[0]?.components?.find(c => c.type === "Enemy");
    check("B's saved scene still holds hp 7 (DW-2.2)", comp?.fields?.hp === 7, JSON.stringify(comp));

    // Close and reopen A: the class is registered again, built-ins still work.
    await menu(page, "File", "Close Project");
    await page.getByText("Open folder…").waitFor({ timeout: 30000 });
    await openFirst(page, A, "Spinner");
    check("reopening A registers Enemy again (DW-2.3)", await classSeen(page, "Enemy", true));
    await selectInHierarchy(page, "Spinner");
    await page.waitForTimeout(400);
    check("a built-in is still addable after the close (DW-2.3)", await offered(page, "Rigidbody") >= 1);

    // The unknown type is the point of B: its one warning is expected.
    const kept = page.logs.filter(l =>
        !(l.includes("GL Driver Message") && l.includes("Performance"))
        && !l.includes("GPU stall due to ReadPixels")
        && !l.includes(`Unknown component type "Enemy"`));
    check("no page errors", kept.length === 0, kept.join(" | "));
});
