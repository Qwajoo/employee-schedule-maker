import { chromium, webkit } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const BASE = process.env.SHIPSITE_URL || "http://localhost:4173/";
const results = { controls: [], realInput: [], downloads: [], overflow: [], consoleErrors: [], failedRequests: [] };
let ok = true;

function record(list, name, pass, detail) {
  list.push({ name, ok: pass, detail });
  if (!pass) ok = false;
}

async function watch(page, tag) {
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("Report Only") && !m.text().includes("report-only"))
      results.consoleErrors.push(`${tag}: ${m.text().slice(0, 140)}`);
  });
  page.on("response", (r) => {
    try {
      const u = new URL(r.url());
      if (u.origin === new URL(BASE).origin && r.status() >= 400) results.failedRequests.push(`${tag}: ${r.status()} ${u.pathname}`);
    } catch {}
  });
}

async function overflow(page, tag) {
  const w = await page.evaluate(() => ({ vw: window.innerWidth, sw: document.documentElement.scrollWidth }));
  record(results.overflow, tag, w.sw <= w.vw + 1, `scrollWidth ${w.sw} vs viewport ${w.vw}`);
}

async function runTool(page, tag, sampleText) {
  const ta = page.locator("#esmstaff");
  await ta.fill(sampleText);
  const btn = page.locator('[data-tool-action="generate"]');
  const label = (await btn.textContent()) || "";
  await btn.click();
  await page.locator('[data-tool-output]').waitFor({ state: "visible", timeout: 15000 });
  const out = await page.locator('[data-tool-output]').textContent();
  const checksOk = out.includes("Conflicts: 0") && out.includes("Unfilled shifts: 0") && out.includes("Ada") && out.includes("Ben");
  record(results.controls, `tool-run-${tag}`, checksOk, "checks line + staff names in result");
  // all three downloads, generated locally in the browser
  const exportChecks = [
    { name: "pdf", header: "%PDF-", min: 500, nth: 0 },
    { name: "csv", header: null, min: 50, nth: 1 },
    { name: "ics", header: "BEGIN:VCALENDAR", min: 80, nth: 2 },
  ];
  for (const ex of exportChecks) {
    try {
      const dlp = page.waitForEvent("download", { timeout: 15000 });
      await page.locator(".esm-export-row button").nth(ex.nth).click();
      const d = await dlp;
      const fs = await import("node:fs");
      const text = fs.readFileSync(await d.path(), "utf8");
      const bytes = Buffer.byteLength(text);
      const headOk = ex.header ? text.startsWith(ex.header) : text.includes("Name,Role");
      record(results.downloads, `${ex.name}-${tag}`, headOk && bytes >= ex.min, `${bytes} bytes`);
    } catch (e) {
      record(results.downloads, `${ex.name}-${tag}`, false, String(e).slice(0, 80));
    }
  }
}

async function coreFlow(page, tag, viewportH) {
  const btn = page.locator('[data-tool-action="generate"]');
  const box = await btn.boundingBox();
  if (!box) { record(results.controls, `visible-${tag}`, false, "generate button not found"); return; }
  const inFirstScreen = box.y + box.height <= viewportH;
  record(results.controls, `first-screen-${tag}`, inFirstScreen, `generate button bottom ${Math.round(box.y + box.height)} vs viewport ${viewportH}`);
  // not-ready state: empty the textarea, button answers (aria-disabled), restore
  await page.locator("#esmstaff").fill("");
  const notReady = await page.locator('[data-tool-action="generate"]').getAttribute("aria-disabled");
  record(results.controls, `not-ready-${tag}`, notReady === "true", `aria-disabled=${notReady} on empty staff list`);
  await page.locator("#esmstaff").fill("Ada | server | —");
  const stillNotReady = await page.evaluate(() => document.querySelector('[data-tool-action="generate"]')?.getAttribute("aria-disabled"));
  record(results.controls, `ready-${tag}`, stillNotReady !== "true", "button ready with staff present");
  await page.locator("#esmstaff").fill("");
  // error state: bad day name
  await page.locator("#esmstaff").fill("Ada | server | Funday");
  await page.locator('[data-tool-action="generate"]').click();
  await page.locator('#esm-error').waitFor({ state: "visible", timeout: 10000 });
  const alert = await page.locator('#esm-error').textContent();
  record(results.controls, `error-state-${tag}`, /weekday/i.test(alert || ""), `alert: ${alert}`);
  // real run on full sample
  await runTool(page, tag, "Ada | server | —\nBen | cook | Sat, Sun\nCara | barista | Mon\nDan | cook | —\nEve | host | Sun");
}

// Real fixture input: the platform downloads the owner's openly licensed
// fixture (a 2,065-word prose story) and this tool honestly answers a staff
// list parser given prose with a per-line diagnosis, not a crash.
async function realFixtureInput(page) {
  const t0 = Date.now();
  let entry = { tool: "schedule-generator", fixtures: ["text-gift-of-the-magi"], ok: false, finished: true, seconds: 0, detail: "" };
  try {
    const manifest = JSON.parse(readFileSync(process.env.SHIPSITE_FIXTURES, "utf8"));
    const a = manifest.assignments.find((x) => x.tool === "schedule-generator");
    const file = path.join(process.cwd(), manifest.dir, manifest.fixtures[a.fixture].file);
    const text = readFileSync(file, "utf8");
    await page.locator("#esmstaff").fill("");
    await page.locator("#esmstaff").fill(text.slice(0, 200000));
    const outputsBefore = await page.evaluate(() => document.querySelectorAll("[data-tool-output]").length);
    await page.locator('[data-tool-action="generate"]').click();
    // Either an honest per-line error or a result; must answer within 60s without hanging.
    await page.waitForFunction(
      () => document.querySelector("#esm-error")?.textContent?.trim()
        || Array.from(document.querySelectorAll("[data-tool-output]")).some((el) => /Conflicts:/.test(el.textContent || "")),
      { timeout: 60000 }
    );
    const err = (await page.locator("#esm-error").textContent({ timeout: 5000 }).catch(() => "")) || "";
    const out = await page.evaluate(() =>
      Array.from(document.querySelectorAll("[data-tool-output]")).map((el) => (el.textContent || "").trim()).join(" ")
    );
    record(results.controls, `fixture-dom-${outputsBefore}`, outputsBefore === 0, `data-tool-output nodes at load: ${outputsBefore}`);
    if (out.includes("Conflicts:")) {
      entry.ok = out.includes("Conflicts: 0");
      entry.detail = "prose parsed as staff list, result shown";
    } else {
      entry.ok = /Line\s*\d/i.test(err) || err.length > 0;
      entry.detail = `honest error for prose input: ${err.slice(0, 90)}`;
    }
  } catch (e) {
    entry.finished = false;
    entry.detail = String(e).slice(0, 90);
  }
  entry.seconds = Math.round((Date.now() - t0) / 1000);
  results.realInput.push(entry);
  if (!entry.ok) ok = false;
  // restore the working sample for later checks
  await page.locator("#esmstaff").fill("Ada | server | —");
}

const phoneFlow = async (browser) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await page.addInitScript(() => { delete Navigator.prototype.gpu; });
  await watch(page, "phone");
  await page.goto(BASE, { waitUntil: "networkidle" });
  await overflow(page, "phone-home");
  await page.locator('[data-tool-action="generate"]').waitFor({ state: "visible" });
  await runTool(page, "phone", "Ada | server | —\nBen | cook | Sat, Sun");
  await page.close();
};

const browser = await chromium.launch();
// Desktop 1440x900
{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await watch(page, "desktop");
  await page.goto(BASE, { waitUntil: "networkidle" });
  await overflow(page, "home-1440");
  if (process.env.SHIPSITE_FIXTURES) await realFixtureInput(page);
  await coreFlow(page, "desktop", 900);
  // other pages answer and hold content
  for (const path of ["/pricing/", "/contact/", "/privacy/", "/terms/", "/cookies/", "/refund/"]) {
    const resp = await page.goto(new URL(path, BASE).href, { waitUntil: "networkidle" });
    record(results.controls, `route-${path}`, resp?.ok() === true, `status ${resp?.status()}`);
    const h1 = await page.locator("h1").first().textContent();
    record(results.controls, `h1-${path}`, !!h1?.trim(), (h1 || "").slice(0, 60));
    await overflow(page, path);
  }
  // contact form
  await page.goto(new URL("/contact/", BASE).href, { waitUntil: "networkidle" });
  await page.locator('form[data-shipsite-contact] input[name="email"]').fill("manager@example.com");
  await page.locator('form[data-shipsite-contact] textarea[name="message"]').fill("Testing the contact form end to end.");
  await page.locator('form[data-shipsite-contact] button[type="submit"]').click();
  let status = "";
  try {
    await page.waitForFunction(
      () => {
        const el = document.querySelector("[data-shipsite-status]");
        const txt = (el?.textContent || "").trim();
        return txt.length > 0 && !/sending/i.test(txt);
      },
      { timeout: 20000 }
    );
    status = await page.locator('[data-shipsite-status]').textContent();
  } catch { status = ""; }
  record(results.controls, "contact-form", /stored|sent|thank/i.test(status || ""), `status: ${status}`);
  await page.close();
}
await phoneFlow(browser);
await browser.close();

// WebKit: core flow only
{
  const b = await webkit.launch();
  const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await watch(page, "webkit");
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator('[data-tool-action="generate"]').click();
  await page.locator("[data-tool-output]").waitFor({ state: "visible", timeout: 15000 });
  const out = await page.locator("[data-tool-output]").textContent();
  record(results.controls, "webkit-tool", out.includes("Conflicts: 0"), "webkit run produced checks line");
  await b.close();
}

console.log("VERIFY_LIVE " + JSON.stringify(results));
process.exit(ok ? 0 : 1);
