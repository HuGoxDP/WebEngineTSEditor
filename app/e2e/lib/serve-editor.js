// Minimal static SPA server for the editor e2e: serves app/dist/browser
// under the /editor/ mount (the build's <base href="/editor/">), rewriting
// unknown non-asset paths to /editor/index.html so Angular routing works.
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.argv[2] || 8093);
// This file lives in app/e2e/lib; the build is at app/dist/browser.
const ROOT = path.resolve(__dirname, "..", "..", "dist", "browser");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".ts": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split("?")[0]);
  // The editor is served from the /editor/ mount; the files live at the root.
  let rel = urlPath;
  if (rel.startsWith("/editor/")) rel = rel.slice("/editor/".length);
  else if (rel === "/editor") rel = "index.html";

  if (rel === "" || rel === "index.html") {
    rel = "index.html";
  }

  let filePath = path.join(ROOT, rel);
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); res.end("forbidden"); return; }

  fs.stat(filePath, (err, st) => {
    if (!err && st.isFile()) {
      const mime = MIME[path.extname(filePath)] || "application/octet-stream";
      res.writeHead(200, { "Content-Type": mime });
      fs.createReadStream(filePath).pipe(res);
      return;
    }
    // SPA fallback: serve the app shell for any unknown (non-asset) path.
    fs.readFile(path.join(ROOT, "index.html"), (e2, body) => {
      if (e2) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(body);
    });
  });
}).listen(PORT, "127.0.0.1", () => {
  console.log(`editor e2e server on http://127.0.0.1:${PORT}/editor/ (root ${ROOT})`);
});
