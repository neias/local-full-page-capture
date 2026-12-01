// End-to-end smoke test for Local Full Page Capture in a throwaway Chrome profile.
//
// Usage: node tests/e2e/chrome-e2e.mjs [extension-parent-dir]
//   Loads <dir>/extension (default: this repo) into a fresh profile in the OS
//   temp folder and drives it over the DevTools protocol. Set CHROME_PATH if
//   Chrome isn't in the default Windows location.
//
// Branded Chrome 137+ ignores --load-extension, so the extension is loaded
// with Extensions.loadUnpacked, which needs --remote-debugging-pipe and
// --enable-unsafe-extension-debugging. A window opens while it runs; leave it
// visible (captureVisibleTab needs a visible tab).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";

const repo = process.argv[2] || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const chromePath = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const work = fs.mkdtempSync(path.join(os.tmpdir(), "lfpc-e2e-"));
const extDir = path.join(work, "ext");
const profile = path.join(work, "profile");
const dl = path.join(work, "downloads");
fs.mkdirSync(dl, { recursive: true });
fs.cpSync(path.join(repo, "extension"), extDir, { recursive: true });
// Test-only: automation can't make the user gesture that grants activeTab.
const man = JSON.parse(fs.readFileSync(path.join(extDir, "manifest.json"), "utf8"));
man.host_permissions = ["<all_urls>"];
fs.writeFileSync(path.join(extDir, "manifest.json"), JSON.stringify(man, null, 2));
// Allow repeated downloads from one site without the address-bar prompt.
fs.mkdirSync(path.join(profile, "Default"), { recursive: true });
fs.writeFileSync(
  path.join(profile, "Default", "Preferences"),
  JSON.stringify({ profile: { default_content_setting_values: { automatic_downloads: 1 } }, download: { prompt_for_download: false, default_directory: dl } })
);

// ---- test pages ----
const LEAK_WATCH = `
window.__leaks = []; window.__anchors = 0;
new MutationObserver((recs) => { for (const r of recs) for (const n of r.addedNodes) {
  if (n.nodeName && n.nodeName.toLowerCase() === 'a') { window.__anchors++;
    if (n.href && n.href.startsWith('blob:')) fetch(n.href).then(r => r.blob()).then(b => window.__leaks.push(b.size)).catch(e => window.__leaks.push('err:' + e.message)); } } })
  .observe(document, { childList: true, subtree: true });
document.addEventListener('click', (e) => { if (e.target && e.target.href && String(e.target.href).startsWith('blob:')) window.__leaks.push('click:' + e.target.href); }, true);`;
const blocks = Array.from({ length: 30 }, (_, i) => `<div style="height:200px;background:hsl(${i * 12},70%,60%);font:bold 40px sans-serif;padding:20px">Block ${i}</div>`).join("");
const pages = {
  "/long.html": `<!doctype html><title>long</title><body style="margin:0"><header style="position:sticky;top:0;height:60px;background:#111;color:#fff;font:24px sans-serif;z-index:5">Sticky header</header>${blocks}<script>${LEAK_WATCH}</script>`,
  "/select.html": `<!doctype html><title>select</title><body style="margin:0">${blocks}<script>${LEAK_WATCH}
  window.__fired = 0; setInterval(() => { window.__fired++; window.dispatchEvent(new Event('__fps_cancel_selection')); window.dispatchEvent(new Event('__fps_remove_overlay')); }, 200);</script>`,
  "/doc.svg": `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="1000" height="4000">${Array.from({ length: 20 }, (_, i) => `<rect y="${i * 200}" width="1000" height="200" fill="hsl(${i * 18},70%,60%)"/><text x="20" y="${i * 200 + 60}" font-size="40">Row ${i}</text>`).join("")}</svg>`,
};
const server = http.createServer((req, res) => {
  const body = pages[req.url];
  if (!body) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": req.url.endsWith(".svg") ? "image/svg+xml" : "text/html" }).end(body);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---- Chrome over --remote-debugging-pipe ----
const chrome = spawn(
  chromePath,
  [
    `--user-data-dir=${profile}`,
    "--remote-debugging-pipe",
    "--enable-unsafe-extension-debugging",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=CalculateNativeWinOcclusion",
    "--disable-backgrounding-occluded-windows",
    "--window-size=1200,900",
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }
);
const out = chrome.stdio[3];
const inp = chrome.stdio[4];
let nextId = 1;
const pending = new Map();
const listeners = [];
let buf = "";
inp.on("data", (d) => {
  buf += d.toString("utf8");
  let i;
  while ((i = buf.indexOf("\0")) >= 0) {
    const msg = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    } else for (const l of listeners) l(msg);
  }
});
function send(method, params = {}, sessionId) {
  const id = nextId++;
  out.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0");
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function evalIn(sessionId, expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function waitFor(fn, ms = 30000, step = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(step);
  }
  throw new Error("timeout");
}
async function attach(targetId) {
  return (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
}

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  â€” " + detail : ""}`);
};

function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length };
}
const newDownloads = (() => {
  const seen = new Set();
  return async () => {
    const f = await waitFor(async () => {
      const files = fs.readdirSync(dl).filter((n) => !seen.has(n) && !n.endsWith(".crdownload") && !n.endsWith(".tmp"));
      return files.length ? files : null;
    }, 20000);
    f.forEach((n) => seen.add(n));
    return f;
  };
})();

try {
  await sleep(1500);
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dl });
  const { id: extId } = await send("Extensions.loadUnpacked", { path: extDir });
  console.log("extension id", extId);

  const page = (await send("Target.getTargets")).targetInfos.find((t) => t.type === "page");
  const ps = await attach(page.targetId);
  await send("Page.enable", {}, ps);
  const sw = await waitFor(async () =>
    (await send("Target.getTargets")).targetInfos.find((t) => t.type === "service_worker" && t.url.includes(extId))
  );
  let ss = await attach(sw.targetId);

  const idbCount = () => evalIn(ss, "fpsTx('readonly', s => fpsReq(s.count()))");
  async function capture(opts) {
    await evalIn(ss, `lastState = { phase: 'idle', at: 0 }; true`);
    const started = await evalIn(ss, `activeTab().then(t => begin(t, ${JSON.stringify(opts)}))`);
    if (!started.ok) return { phase: "error", message: started.error };
    return waitFor(async () => {
      const s = await evalIn(ss, "lastState");
      return ["done", "error", "cancelled"].includes(s.phase) ? s : null;
    }, 120000, 500);
  }
  async function goto(url) {
    await send("Page.navigate", { url }, ps);
    await sleep(1500);
    await send("Page.bringToFront", {}, ps);
    await sleep(300);
  }

  // A: full page, straight to Downloads (the 0.2.2 detached-link change)
  await goto(base + "/long.html");
  let s = await capture({ mode: "full", after: "download", format: "png" });
  check("A full+download finishes", s.phase === "done", s.message);
  let files = await newDownloads().catch(() => []);
  check("A file downloaded", files.length === 1, files.join(", "));
  if (files[0]) {
    const sz = pngSize(path.join(dl, files[0]));
    check("A image is page-tall", sz.h > 5000, `${sz.w}Ã—${sz.h}, ${sz.bytes} B`);
  }
  await sleep(2500);
  const leak = await evalIn(ps, "({ anchors: window.__anchors, leaks: window.__leaks })");
  check("A page saw no download link / blob", leak.anchors === 0 && leak.leaks.length === 0, JSON.stringify(leak));
  check("A IndexedDB empty after download", (await idbCount()) === 0);

  // B: full page, preview tab
  s = await capture({ mode: "full", after: "preview", format: "png" });
  check("B full+preview finishes", s.phase === "done", s.message);
  const viewer = await waitFor(async () =>
    (await send("Target.getTargets")).targetInfos.find((t) => t.type === "page" && t.url.includes("viewer.html"))
  );
  const vs = await attach(viewer.targetId);
  const vinfo = await waitFor(() => evalIn(vs, "document.getElementById('shot').naturalHeight ? { h: document.getElementById('shot').naturalHeight, meta: document.getElementById('meta').textContent } : null"));
  check("B preview shows the image", vinfo.h > 5000, vinfo.meta);
  check("B IndexedDB empty after preview loads", (await idbCount()) === 0);
  await send("Target.closeTarget", { targetId: viewer.targetId });
  await send("Target.activateTarget", { targetId: page.targetId });
  await sleep(500);

  // C: SVG document, straight to Downloads
  await goto(base + "/doc.svg");
  s = await capture({ mode: "full", after: "download", format: "png" });
  check("C SVG full+download finishes", s.phase === "done", s.message);
  files = await newDownloads().catch(() => []);
  check("C SVG file downloaded", files.length === 1, files.join(", "));

  // D: area selection while the page spams the old (pre-0.2.2) cancel events
  await goto(base + "/select.html");
  const started = capture({ mode: "selection", after: "download", format: "png" });
  await waitFor(async () => (await evalIn(ss, "lastState")).phase === "selecting");
  await sleep(1500); // page fires ~7 fake cancel events meanwhile
  const stillSelecting = (await evalIn(ss, "lastState")).phase === "selecting";
  check("D page can't cancel the selection", stillSelecting);
  for (const [type, x, y] of [["mouseMoved", 100, 120], ["mousePressed", 100, 120], ["mouseMoved", 250, 200], ["mouseMoved", 400, 320], ["mouseReleased", 400, 320]]) {
    await send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 }, ps);
    await sleep(60);
  }
  s = await started;
  check("D selection finishes", s.phase === "done", s.message);
  files = await newDownloads().catch(() => []);
  if (files[0]) {
    const sz = pngSize(path.join(dl, files[0]));
    const dpr = await evalIn(ps, "devicePixelRatio");
    check("D selection size â‰ˆ 300Ã—200 CSS px", Math.abs(sz.w / dpr - 300) <= 2 && Math.abs(sz.h / dpr - 200) <= 2, `${sz.w}Ã—${sz.h} @dpr ${dpr}`);
  } else check("D selection file downloaded", false);

  // E: popup â€” two strategies, no Open preview link, saved "panel" falls back to auto
  await evalIn(ss, "chrome.storage.local.set({ options: { mode: 'full', strategy: 'panel', format: 'png', quality: 0.92, after: 'preview', delay: 0 } })");
  const { targetId: popupId } = await send("Target.createTarget", { url: `chrome-extension://${extId}/popup.html` });
  const pops = await attach(popupId);
  const pinfo = await waitFor(() =>
    evalIn(pops, "document.readyState === 'complete' && ({ opts: [...document.querySelectorAll('#strategy option')].map(o => o.value), value: document.getElementById('strategy').value, preview: !!document.getElementById('openPreview') })")
  );
  await sleep(500);
  const pval = await evalIn(pops, "document.getElementById('strategy').value");
  check("E popup lists auto + document only", JSON.stringify(pinfo.opts) === '["auto","document"]', JSON.stringify(pinfo.opts));
  check("E saved 'panel' shows as auto", pval === "auto", pval);
  check("E no Open preview link", pinfo.preview === false);
  await send("Target.closeTarget", { targetId: popupId });

  // F: leftover capture is cleared when the extension is reloaded (onInstalled)
  await evalIn(ss, "fpsPutCapture({ id: 'leftover', blob: new Blob(['x']), createdAt: Date.now() })");
  check("F leftover written", (await idbCount()) === 1);
  const re = await send("Extensions.loadUnpacked", { path: extDir }); check("F reload keeps the same id", re.id === extId, re.id);
  await sleep(2500);
  const sw2 = await waitFor(async () =>
    (await send("Target.getTargets")).targetInfos.find((t) => t.type === "service_worker" && t.url.includes(extId))
  );
  ss = await attach(sw2.targetId);
  await sleep(1000);
  check("F leftover cleared on reload", (await idbCount()) === 0);
} catch (e) {
  check("harness", false, e.stack || String(e));
} finally {
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  try { await send("Browser.close"); } catch (_) {}
  setTimeout(() => {
    try { chrome.kill(); } catch (_) {}
    server.close();
    // Chrome may still hold profile files for a moment; leftovers in temp are harmless.
    setTimeout(() => {
      try { fs.rmSync(work, { recursive: true, force: true }); } catch (_) {}
      process.exit(failed ? 1 : 0);
    }, 1000);
  }, 1500);
}

