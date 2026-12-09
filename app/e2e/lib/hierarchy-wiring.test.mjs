// hierarchy-wiring.test.mjs — Phase 3 of B2d: source checks for DW-3.1, DW-3.2, DW-3.4.
// Run with: cd app && node --test e2e/lib/hierarchy-wiring.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = (rel) => readFileSync(join(here, "..", "..", "src", "app", rel), "utf8");

// ── DW-3.1: every call site and hook exists; scene.service.ts imports neither
// the store nor the service; the service does not import PlayModeService ─────
test("DW-3.1: scene.service.ts imports neither the store nor HierarchyStateService", () => {
    const s = src("services/scene.service.ts");
    assert.ok(!s.includes("view-state"), "scene.service.ts must not import view-state.ts");
    assert.ok(!s.includes("HierarchyStateService"), "scene.service.ts must not import HierarchyStateService");
    assert.ok(!s.includes("hierarchy-state"), "scene.service.ts must not import hierarchy-state.service");
});

test("DW-3.1: hierarchy-state.service.ts does not import PlayModeService", () => {
    const s = src("services/hierarchy-state.service.ts");
    assert.ok(!s.includes("PlayModeService"), "HierarchyStateService must not import PlayModeService");
});

test("DW-3.1: SceneService exposes beforeSnapshot and afterLoad Sets", () => {
    const s = src("services/scene.service.ts");
    assert.ok(s.includes("beforeSnapshot"), "SceneService must expose beforeSnapshot");
    assert.ok(s.includes("afterLoad"), "SceneService must expose afterLoad");
});

test("DW-3.1: commands.service.ts has all required call sites", () => {
    const s = src("services/commands.service.ts");
    // _resetScene: void sceneOpened(null)
    const resetMatch = s.match(/_resetScene\(\)[\s\S]*?void this\._hierarchy\.sceneOpened\(null\)/);
    assert.ok(resetMatch, "_resetScene must call void this._hierarchy.sceneOpened(null)");

    // _loadDefaultScene: sceneOpened between scenePath.set and noteLoaded
    const loadMatch = s.match(/_loadDefaultScene[\s\S]*?this\._project\.scenePath\.set\(DEFAULT_SCENE\);[\s\S]*?this\._hierarchy\.sceneOpened\(DEFAULT_SCENE\);[\s\S]*?noteLoaded\(DEFAULT_SCENE\)/);
    assert.ok(loadMatch, "_loadDefaultScene must call sceneOpened between scenePath.set and noteLoaded");

    // openProjectEntry: sceneOpened between scenePath.set and noteLoaded
    const openMatch = s.match(/openProjectEntry[\s\S]*?this\._project\.scenePath\.set\(entry\.path\);[\s\S]*?this\._hierarchy\.sceneOpened\(entry\.path\);[\s\S]*?noteLoaded\(entry\.path\)/);
    assert.ok(openMatch, "openProjectEntry must call sceneOpened between scenePath.set and noteLoaded");

    // openSceneFile: void sceneOpened(null) after scenePath.set(null)
    const fileMatch = s.match(/openSceneFile[\s\S]*?this\._project\.scenePath\.set\(null\);[\s\S]*?void this\._hierarchy\.sceneOpened\(null\)/);
    assert.ok(fileMatch, "openSceneFile must call void this._hierarchy.sceneOpened(null) after scenePath.set(null)");

    // _writeScene: flags() before serialize, savedAs after noteSaved
    const writeMatch = s.match(/_writeScene[\s\S]*?this\._hierarchy\.flags\(\);[\s\S]*?JSON\.stringify\(this\._scene\.serialize\(\)[\s\S]*?noteSaved\(path, revision\);[\s\S]*?this\._hierarchy\.savedAs\(path, flags\)/);
    assert.ok(writeMatch, "_writeScene must call flags() before serialize and savedAs after noteSaved");

    // closeProject: flush after confirmDiscard, before _resetScene
    const closeMatch = s.match(/closeProject[\s\S]*?_confirmDiscard\(\)[\s\S]*?this\._hierarchy\.flush\(\);[\s\S]*?_resetScene\(\)/);
    assert.ok(closeMatch, "closeProject must call flush after confirmDiscard, before _resetScene");

    // _enter: flush before status.set('closed')
    const enterMatch = s.match(/_enter\([\s\S]*?this\._hierarchy\.flush\(\);[\s\S]*?status\.set\('closed'\)/);
    assert.ok(enterMatch, "_enter must call flush before status.set('closed')");

    // createProject browser branch: flush before status.set('closed')
    const createMatch = s.match(/createProject[\s\S]*?this\._hierarchy\.flush\(\);[\s\S]*?status\.set\('closed'\)/);
    assert.ok(createMatch, "createProject browser branch must call flush before status.set('closed')");
});

// ── DW-3.2: no await between scenePath.set and sceneOpened in the three call sites
test("DW-3.2: no await between scenePath.set and sceneOpened in _loadDefaultScene", () => {
    const s = src("services/commands.service.ts");
    // Extract the body of _loadDefaultScene
    const m = s.match(/private async _loadDefaultScene\(\)[\s\S]*?\n    \}/);
    assert.ok(m, "_loadDefaultScene must exist");
    const body = m[0];
    // Find scenePath.set(DEFAULT_SCENE) and the next sceneOpened
    const setIdx = body.indexOf("this._project.scenePath.set(DEFAULT_SCENE)");
    assert.ok(setIdx >= 0, "scenePath.set(DEFAULT_SCENE) must be in _loadDefaultScene");
    const openIdx = body.indexOf("this._hierarchy.sceneOpened(DEFAULT_SCENE)", setIdx);
    assert.ok(openIdx > setIdx, "sceneOpened(DEFAULT_SCENE) must follow scenePath.set(DEFAULT_SCENE)");
    // No await between them
    const between = body.slice(setIdx, openIdx);
    assert.ok(!between.includes("await"), `no await between scenePath.set and sceneOpened in _loadDefaultScene: ${JSON.stringify(between)}`);
});

test("DW-3.2: no await between scenePath.set and sceneOpened in openProjectEntry", () => {
    const s = src("services/commands.service.ts");
    const m = s.match(/public async openProjectEntry\(entry: ProjectEntry\)[\s\S]*?\n    \}/);
    assert.ok(m, "openProjectEntry must exist");
    const body = m[0];
    const setIdx = body.indexOf("this._project.scenePath.set(entry.path)");
    assert.ok(setIdx >= 0, "scenePath.set(entry.path) must be in openProjectEntry");
    const openIdx = body.indexOf("this._hierarchy.sceneOpened(entry.path)", setIdx);
    assert.ok(openIdx > setIdx, "sceneOpened(entry.path) must follow scenePath.set(entry.path)");
    const between = body.slice(setIdx, openIdx);
    assert.ok(!between.includes("await"), `no await between scenePath.set and sceneOpened in openProjectEntry: ${JSON.stringify(between)}`);
});

test("DW-3.2: no await between scenePath.set and sceneOpened in openSceneFile", () => {
    const s = src("services/commands.service.ts");
    const m = s.match(/public async openSceneFile\(\)[\s\S]*?\n    \}/);
    assert.ok(m, "openSceneFile must exist");
    const body = m[0];
    const setIdx = body.indexOf("this._project.scenePath.set(null)");
    assert.ok(setIdx >= 0, "scenePath.set(null) must be in openSceneFile");
    const openIdx = body.indexOf("this._hierarchy.sceneOpened(null)", setIdx);
    assert.ok(openIdx > setIdx, "sceneOpened(null) must follow scenePath.set(null)");
    const between = body.slice(setIdx, openIdx);
    assert.ok(!between.includes("await"), `no await between scenePath.set and sceneOpened in openSceneFile: ${JSON.stringify(between)}`);
});

// ── DW-3.4: Play Stop calls enterEditMode after clear()
test("DW-3.4: play-mode.service.ts Stop calls enterEditMode after clear()", () => {
    const s = src("services/play-mode.service.ts");
    // Find the stop() method
    const m = s.match(/public stop\(\): void \{[\s\S]*?\n    \}/);
    assert.ok(m, "stop() must exist in PlayModeService");
    const body = m[0];
    const clearIdx = body.indexOf("this._scene.clear()");
    assert.ok(clearIdx >= 0, "stop() must call this._scene.clear()");
    const enterIdx = body.indexOf("Application.enterEditMode()");
    assert.ok(enterIdx >= 0, "stop() must call Application.enterEditMode()");
    assert.ok(enterIdx > clearIdx, "enterEditMode must come after clear() in stop()");
});
