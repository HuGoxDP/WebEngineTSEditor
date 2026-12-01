// scenariocreator-components.mjs — is every component type of an
// editor-exported project registered in the engine that loads it?
//
// WHAT IT PROVES
//   A scene the editor saved can carry a component whose script nobody
//   imports — every Library "Add component" is exactly that: the file lives in
//   scripts/library/, the entry point never imports it, and the platform only
//   evaluates the entry point's import graph (ENGINE-GAPS G6). The engine keeps
//   such a component inert and says so in the page:
//     [SceneSerializer] Unknown component type "<T>" — kept as it was saved
//   A project whose every type resolves gets its real classes instead. The
//   check builds the project with ScenarioCreator — the compiler and packager
//   the platform's content goes through — loads the ZIP in a real browser, and
//   reads the page's own console for that line.
//
// WHY THIS IS A NEW FILE
//   The check belongs inside scenariocreator-check.mjs, but `app/e2e/` is a
//   test path and the gate's test guard refuses any edit to an existing file
//   there. A1 (OWNER-DECISIONS #28, decided in decisions/C4r8-DW-2.2.md)
//   therefore lands here, with the same mechanism. Branch `ec4bb7d`, which
//   edited the guarded file and grepped verify-render.mjs's stdout, is not
//   merged: that browser is spawned with stdio "ignore", so its grep could
//   never fire. The FAIL line's regex and dedupe are reused from it.
//
// D-6 — WHICH ENGINE, AND WHY `--engine` EXISTS
//   The default engine is the bundle ScenarioCreator ships to the platform, so
//   without a flag the check reports what the platform would really do — and
//   that engine predates C4r8, where every pre-linked script is imported before
//   the entry point's awake(). On it a Library component stays unknown, so the
//   wizard project fails naming `Rotator` there. A build that has C4r8 passes:
//   point --engine at a WebEngineTS `dist/WebEngineTS.standalone.js` built from
//   a branch containing it. Nothing is installed and nothing is committed; the
//   flag only decides which bundle this one run serves. eng: nothing else reads
//   it, so a stale default is visible as a named failure, not as a silent pass.
//
// WHAT RETIRES IT
//   B (OWNER-DECISIONS #28): ScenarioCreator's verify-render.mjs forwards the
//   page console. When that lands the capture moves back into the check that
//   owns it and this file goes away.
//
// USAGE
//   node app/e2e/scenariocreator-components.mjs [<project-dir> | --project <dir>] [--engine <standalone.js>]
//
//   <project-dir>   An editor export: scenario.meta.json, scripts/, assets/.
//                   Default: app/.shots/wizard-project, written by `npm run e2e`.
//   --engine <file> The engine bundle to serve. Default: ScenarioCreator's own.
//
// EXIT
//   0  the scenario loaded and drew a first frame, the page console was really
//      captured (the sentinel arrived), and no type was unknown.
//   1  one or more `Unknown component type "<T>"` — G6 is visible in this
//      project. Every distinct type is named, on one FAIL line.
//   2  the check could not run: a usage error, a missing project / meta file /
//      engine bundle / ScenarioCreator, a build failure, a page that never
//      answered, a bundle that threw on import, or a payload without the
//      sentinel. Fail-closed on purpose: a run that captured nothing cannot
//      claim that nothing was wrong.
//
// Harness pattern copied from platform-pixels.mjs (D-14 precedent): raw browser
// spawn on swiftshader, server.listen(0), POST /result back to this process,
// kill + close in finally. Browser selection is that file's too: BROWSER
// overrides everything, E2E_BROWSER_CHANNEL picks msedge (default) / chromium /
// "" (Playwright's headless shell). RENDER_TIMEOUT_MS overrides the 120 s wait.

import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path, { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const CREATOR = resolve(HERE, "../../../ScenarioCreator");
const RELEASE = resolve(CREATOR, "ReleaseScenarios");
/** The one name this check uses inside ScenarioCreator, copied and removed per run. */
const NAME = "_EditorCheckComponents";
/** The page's own proof that its console was wrapped before the engine logged. */
const SENTINEL = "[components-check] console capture live";
/** The engine's line for a type no imported script registered (reused from ec4bb7d). */
const UNKNOWN_TYPE = /Unknown component type "([^"]+)"/g;
/** `??`, not `||`: set-but-empty is a choice (the headless shell), not "unset". */
const CHANNEL = process.env.E2E_BROWSER_CHANNEL ?? "msedge";

const MIME = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript",
    ".json": "application/json", ".zip": "application/zip",
};

/** How long the page may take to answer at all. The page's own first-frame wait is 60 s. */
const TIMEOUT_MS = (() => {
    const raw = Number(process.env.RENDER_TIMEOUT_MS ?? 120000);
    return Number.isFinite(raw) && raw > 0 ? raw : 120000;
})();

function usage(problem) {
    console.error(`${problem}\nusage: node app/e2e/scenariocreator-components.mjs [<project-dir> | --project <dir>] [--engine <standalone.js>]`);
    process.exit(2);
}

const args = process.argv.slice(2);
let projectArg = null, engineArg = null;
for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--project" || a === "--engine") {
        const v = args[++i];
        if (v === undefined || v === "" || v.startsWith("-")) usage(`${a} needs a path`);
        if (a === "--project") projectArg = v;
        else engineArg = v;
    } else if (a.startsWith("-")) {
        usage(`unknown argument: ${a}`);
    } else if (projectArg === null) {
        projectArg = a;
    } else {
        usage("one project only — pass the second one through another run");
    }
}

const PROJECT = resolve(projectArg ?? resolve(HERE, "../../.shots", "wizard-project"));
const ENGINE_BUNDLE = resolve(engineArg ?? resolve(CREATOR, "node_modules", "WebEngineTS", "dist", "WebEngineTS.standalone.js"));

// Everything below runs before a single byte of another repository's tree is
// touched, so a bad invocation costs nothing but the message.
if (!existsSync(PROJECT)) {
    console.error(`No project at ${PROJECT}. Point the check at an editor export, or run \`npm run e2e\` first.`);
    process.exit(2);
}
if (!existsSync(resolve(PROJECT, "scenario.meta.json"))) {
    console.error(`${PROJECT} has no scenario.meta.json — it is not an editor export.`);
    process.exit(2);
}
if (!existsSync(ENGINE_BUNDLE)) {
    console.error(`No engine bundle at ${ENGINE_BUNDLE}. Pass --engine <WebEngineTS dist/WebEngineTS.standalone.js>.`);
    process.exit(2);
}
if (!existsSync(resolve(CREATOR, "node_modules"))) {
    console.error(`ScenarioCreator has no node_modules at ${CREATOR}. Run \`npm install\` there first.`);
    process.exit(2);
}

/** Take back exactly what a run of this check leaves in ScenarioCreator. */
function cleanup() {
    // The streaming manifest names the content-addressed objects it wrote; take
    // back exactly those (copied from scenariocreator-check.mjs).
    const manifest = resolve(RELEASE, `${NAME}.scenario.json`);
    if (existsSync(manifest)) {
        const objects = new Set(readFileSync(manifest, "utf8").match(/objects\/[0-9a-f]{2}\/[0-9a-f]+\.[A-Za-z0-9]+/g) ?? []);
        for (const object of objects) rmSync(resolve(RELEASE, object), { force: true });
    }
    rmSync(resolve(RELEASE, `${NAME}.zip`), { force: true });
    rmSync(manifest, { force: true });
    rmSync(resolve(CREATOR, "Scenarios", NAME), { recursive: true, force: true });
}

/** The tail of a failed child process, as scenariocreator-check.mjs prints it. */
const tail = (err) => String(err.stdout ?? err.message).split("\n").slice(-6).join(" | ");

/** Newest Playwright browser build under %LOCALAPPDATA%/ms-playwright, or null. */
function playwrightExe(prefix, rel) {
    if (!process.env.LOCALAPPDATA) return null;
    const root = resolve(process.env.LOCALAPPDATA, "ms-playwright");
    if (!existsSync(root)) return null;
    const dirs = readdirSync(root).filter((d) => d.startsWith(prefix)).sort().reverse();
    for (const d of dirs) {
        const exe = resolve(root, d, rel);
        if (existsSync(exe)) return exe;
    }
    return null;
}

function findBrowser() {
    if (process.env.BROWSER) {
        if (existsSync(process.env.BROWSER)) return process.env.BROWSER;
        throw new Error(`BROWSER is set but does not exist: ${process.env.BROWSER}`);
    }
    if (CHANNEL === "chromium") {
        const exe = playwrightExe("chromium-", path.join("chrome-win64", "chrome.exe"));
        if (exe) return exe;
        throw new Error("E2E_BROWSER_CHANNEL=chromium but no Playwright Chromium under %LOCALAPPDATA%/ms-playwright. Set BROWSER=<exe>.");
    }
    if (CHANNEL === "") {
        const exe = playwrightExe("chromium_headless_shell-", path.join("chrome-headless-shell-win64", "chrome-headless-shell.exe"));
        if (exe) return exe;
        throw new Error("E2E_BROWSER_CHANNEL='' but no Playwright headless shell under %LOCALAPPDATA%/ms-playwright. Set BROWSER=<exe>.");
    }
    if (CHANNEL !== "msedge") {
        throw new Error(`Unsupported E2E_BROWSER_CHANNEL "${CHANNEL}". Use msedge, chromium, empty (headless shell), or BROWSER=<exe>.`);
    }
    const candidates = [
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    ];
    for (const c of candidates) if (existsSync(c)) return c;
    try {
        const out = execFileSync("where.exe", ["msedge.exe"], { encoding: "utf8" });
        const first = out.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
        if (first && existsSync(first)) return first;
    } catch { /* fall through */ }
    throw new Error("No browser found. Set BROWSER=<path to msedge.exe or chrome.exe>.");
}

// The page. Two scripts on purpose: the capture shim is a CLASSIC script, so it
// is evaluated before any module and wraps the console before the engine — a
// module bundle — can log into it. The sentinel it emits last is the page's own
// statement that the shim ran; a payload without it captured nothing, and a
// check that captured nothing proves nothing (fail-closed).
const HARNESS = `<!doctype html>
<meta charset="utf-8">
<title>scenario creator components check</title>
<style>html,body{margin:0;background:#111} canvas{display:block}</style>
<script type="importmap">
{ "imports": { "WebEngineTS": "/engine.js" } }
</script>
<canvas id="c" width="640" height="480"></canvas>
<script>
const CAPTURE = { lines: [], sentinel: ${JSON.stringify(SENTINEL)} };
window.__COMPONENTS_CAPTURE__ = CAPTURE;
for (const level of ["warn", "error"]) {
    const original = console[level].bind(console);
    console[level] = function (...args) {
        CAPTURE.lines.push(args.map((a) => typeof a === "string" ? a : String((a && a.message) || a)).join(" "));
        original(...args);
    };
}
window.addEventListener("error", (event) => {
    CAPTURE.lines.push("error: " + String((event && event.message) || event));
});
window.addEventListener("unhandledrejection", (event) => {
    CAPTURE.lines.push("unhandledrejection: " + String((event && event.reason && event.reason.message) || event.reason || event));
});
console.warn(CAPTURE.sentinel);
</script>
<script type="module">
const CAPTURE = window.__COMPONENTS_CAPTURE__;
const payload = { ok: false, captured: [] };

// The engine's own statement that a frame reached the screen (verify-render's
// wait, copied): -1 until the first frame actually drew.
function waitForFirstFrame(scenario, timeoutMs = 60000) {
    return new Promise((resolve) => {
        const started = performance.now();
        (function poll() {
            if (scenario.timeToFirstFrame >= 0) return resolve(scenario.timeToFirstFrame);
            if (performance.now() - started > timeoutMs) return resolve(-1);
            requestAnimationFrame(poll);
        })();
    });
}

const canvas = document.getElementById("c");
try {
    // Dynamic, not static: a bundle that throws while being imported must be
    // reported, not leave the page hanging with nothing posted back.
    const engine = await import("/engine.js");
    payload.engineVersion = (engine.BuildInfo && engine.BuildInfo.version) || null;
    const app = new engine.Application(canvas);
    app.pixelRatio = 1;
    const buf = await (await fetch("/r/${NAME}.zip")).arrayBuffer();
    const scenario = await app.loadScenarioFromBuffer(buf);
    const ttff = await waitForFirstFrame(scenario);
    if (ttff < 0) throw new Error("no frame rendered within 60s");
    // A few more frames so one-shot scenario setup has settled.
    await new Promise((done) => { let n = 0; (function tick() { if (++n > 5) return done(); requestAnimationFrame(tick); })(); });
    payload.ok = true;
    payload.ttff = Math.round(ttff);
} catch (err) {
    payload.error = String((err && err.message) || err);
}

payload.captured = CAPTURE.lines;
try {
    await fetch("/result", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
    });
} catch { /* the verdict below says the page could not be heard */ }
document.title = "done";
</script>`;

/** Every distinct type the page named, in the order it named them. */
function unknownTypes(lines) {
    const out = [];
    for (const line of lines) {
        for (const match of line.matchAll(UNKNOWN_TYPE)) {
            if (!out.includes(match[1])) out.push(match[1]);
        }
    }
    return out;
}

async function main() {
    build();

    const browser = findBrowser(); // before anything is opened, so a miss exits cleanly
    let resolveResult;
    const resultPromise = new Promise((resolve) => { resolveResult = resolve; });

    const server = createServer((req, res) => {
        if (req.method === "POST" && req.url === "/result") {
            const chunks = [];
            req.on("data", (c) => chunks.push(c));
            req.on("end", () => {
                res.writeHead(204);
                res.end();
                try { resolveResult(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
                catch (err) { resolveResult({ error: `bad result payload: ${err.message}` }); }
            });
            return;
        }
        const url = new URL(req.url, "http://localhost").pathname;
        if (url === "/" || url === "/index.html") {
            res.writeHead(200, { "content-type": MIME[".html"] });
            res.end(HARNESS);
            return;
        }
        if (url === "/engine.js") {
            res.writeHead(200, { "content-type": MIME[".js"] });
            res.end(readFileSync(ENGINE_BUNDLE));
            return;
        }
        if (url.startsWith("/r/")) {
            const abs = path.join(RELEASE, url.slice(3));
            if (abs.startsWith(RELEASE) && existsSync(abs) && statSync(abs).isFile()) {
                res.writeHead(200, { "content-type": MIME[path.extname(abs)] ?? "application/octet-stream" });
                res.end(readFileSync(abs));
                return;
            }
        }
        res.writeHead(404);
        res.end("not found");
    });

    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${server.address().port}`;

    const profile = mkdtempSync(path.join(tmpdir(), "components-"));
    const flags = [
        "--enable-unsafe-swiftshader",
        "--use-angle=swiftshader",
        // Outer size and the background-service flags are platform-pixels.mjs's
        // list, copied: no pixel coordinate is probed here, so the size is only
        // what keeps the harness page's window well formed on a headless run.
        "--window-size=656,631",
        "--no-first-run", "--no-default-browser-check",
        // Chrome's field trials can start background services that race the
        // network service restart and leave the initial page load hung until
        // the timeout. Playwright's own launch always passes these.
        "--disable-field-trial-config", "--disable-component-update", "--no-service-autorun",
        "--disable-extensions", "--disable-background-networking",
        `--user-data-dir=${profile}`,
        base,
    ];
    // The headless shell is headless by nature; --headless=new is for the rest.
    if (!process.env.HEADFUL && !browser.includes("headless-shell")) flags.unshift("--headless=new", "--disable-gpu-sandbox");

    console.log(`[components] ${browser}`);
    console.log(`[components] project ${PROJECT}`);
    console.log(`[components] engine ${ENGINE_BUNDLE}`);
    console.log(`[components] serving ${base}`);

    const child = spawn(browser, flags, { stdio: "ignore" });
    const timeout = new Promise((done) =>
        setTimeout(() => done({ error: `timed out after ${TIMEOUT_MS}ms` }), TIMEOUT_MS));

    let payload;
    try {
        payload = await Promise.race([resultPromise, timeout]);
    } finally {
        child.kill();
        server.close();
        // Best-effort, as platform-pixels: Windows holds the profile briefly.
        try {
            await new Promise((done) => setTimeout(done, 500));
            rmSync(profile, { recursive: true, force: true });
        } catch { /* left behind in %TEMP%; harmless */ }
    }

    // The page console first, whatever the verdict: it is the evidence.
    const lines = Array.isArray(payload && payload.captured) ? payload.captured : [];
    for (const line of lines) console.log(`page: ${line}`);
    console.log(`engine ${(payload && payload.engineVersion) || "unknown"}`);

    if (!payload || payload.error) {
        console.error(`[components] FAILED: ${payload?.error ?? "no result"}`);
        return 2;
    }
    if (!payload.ok) {
        console.error(`[components] FAILED: the scenario never drew a frame — ${payload.error ?? "no payload detail"}`);
        return 2;
    }

    const types = unknownTypes(lines);
    if (types.length > 0) {
        console.error(`FAIL  Unknown component type: ${types.join(", ")}`);
        return 1;
    }
    // Fail-closed, and the single condition on the exit-0 path: no sentinel, no
    // capture, and an uncaptured run cannot report "nothing was wrong".
    if (!lines.includes(SENTINEL)) {
        console.error(`[components] FAILED: no console captured — the sentinel "${SENTINEL}" never arrived`);
        return 2;
    }

    console.log(`PASS  components ${path.basename(PROJECT)}: every component type registered`);
    return 0;
}

/** Copy the project into ScenarioCreator and build its ZIP (ZIP only). */
function build() {
    cleanup(); // a leftover from a killed run must not become part of this build
    cpSync(PROJECT, resolve(CREATOR, "Scenarios", NAME), { recursive: true });
    try {
        execFileSync(process.execPath, [resolve(CREATOR, "build-package.mjs"), "--scenario", NAME], { cwd: CREATOR, encoding: "utf8" });
    } catch (err) {
        throw new Error(`ScenarioCreator build failed: ${tail(err)}`);
    }
    const zip = resolve(RELEASE, `${NAME}.zip`);
    if (!existsSync(zip)) throw new Error(`the build produced no ZIP at ${zip}`);
}

let exitCode = 2;
try {
    exitCode = await main();
} catch (err) {
    console.error(`[components] FAILED: ${err?.message ?? err}`);
} finally {
    // Whatever happened, ScenarioCreator's tree goes back exactly as it was.
    cleanup();
}
process.exit(exitCode);