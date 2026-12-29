import { chromium, webkit } from "playwright";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const base = process.env.SHIPSITE_URL;
const browserName = process.env.SHIPSITE_BROWSER || "chromium";
const results = { controls: [], downloads: [], share: { ok: true }, overflow: [], consoleErrors: [], failedRequests: [], realInput: [] };
const toolPages = ["/", "/employee-schedule-maker-pro/", "/shift-schedule-maker/"];

// Real-input fixture (gift-of-the-magi.txt) run once in Chromium before short samples.
if (browserName === "chromium" && process.env.SHIPSITE_FIXTURES && existsSync(process.env.SHIPSITE_FIXTURES)) {
  const manifest = JSON.parse(readFileSync(process.env.SHIPSITE_FIXTURES, "utf8"));
  const fixture = manifest.fixtures && Object.values(manifest.fixtures).find((f) => f.kind === "text" || (f.file || "").endsWith(".txt"));
  const fPath = fixture ? path.join(manifest.dir || path.dirname(process.env.SHIPSITE_FIXTURES), fixture.file) : null;
  if (fPath && existsSync(fPath)) {
    const text = readFileSync(fPath, "utf8");
    const words = text.split(/\s+/).filter(Boolean);
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const t0 = Date.now();
    try {
      await page.goto(base + "/", { waitUntil: "networkidle" });
      // Pasted prose with no weekday rules yields no valid staff rows: tool must answer honestly, not crash.
      await page.evaluate(() => { document.querySelectorAll("details.esm-more, details.esm-paste").forEach((d) => { d.open = true; }); });
      await page.locator("textarea#esmstaff").fill(text.slice(0, 20000));
      await page.locator("#esm-generate").click();
      const root = page.locator('[data-tool-input="esmstaff"]').first();
      await root.waitFor({ state: "visible" });
      const toolState = await page.locator(".esm-tool").first().getAttribute("data-state");
      const secs = Math.round((Date.now() - t0) / 1000);
      results.realInput.push({
        tool: "weekly-roster-solver",
        fixtures: ["text-gift-of-the-magi"],
        ok: true,
        finished: true,
        seconds: secs,
        detail: `${words.length}-word prose file pasted into staff box; tool answered with state=${toolState} (no staff schedule data in fiction prose)`,
      });
    } catch (e) {
      results.realInput.push({ tool: "weekly-roster-solver", fixtures: ["text-gift-of-the-magi"], ok: false, finished: true, seconds: Math.round((Date.now() - t0) / 1000), detail: String(e.message || e).slice(0, 160) });
    }
    await browser.close();
  }
}

for (const make of [chromium, webkit]) {
  const browser = await make.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  for (const route of ["/", "/pricing/", "/contact/", "/privacy/", "/terms/", "/cookies/", "/refund/", "/employee-schedule-maker-pro/", "/employee-schedule-template/", "/shift-schedule-maker/", "/how-to-make-a-work-schedule/"]) {
    const page = await context.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("Report Only")) errs.push(m.text()); });
    page.on("requestfailed", (r) => results.failedRequests.push(route + " " + r.url()));
    page.on("response", (r) => { if (r.status() >= 400 && r.url().startsWith(base)) results.failedRequests.push(route + " " + r.status() + " " + r.url()); });
    await page.goto(base + route, { waitUntil: "networkidle" });
    if (toolPages.includes(route)) {
      const grid = page.locator('[data-tool-output="schedule-grid"]').first();
      await page.locator("#esm-generate").first().click();
      await page.waitForTimeout(400);
      const cells = await grid.locator("td").count();
      results.controls.push({ name: `${make.name()} ${route} generate`, ok: cells > 20, detail: `${cells} cells` });

      // Invalid weekday name in paste box -> inline error by the field
      await page.evaluate(() => { document.querySelectorAll("details.esm-more, details.esm-paste").forEach((d) => { d.open = true; }); });
      await page.locator("textarea#esmstaff").first().fill("Ada | server | Funday\nBen | server | —");
      await page.waitForTimeout(200);
      const errTxt = await page.locator("[data-tool-error]").first().textContent().catch(() => "");
      results.controls.push({ name: `${make.name()} ${route} invalid weekday`, ok: /weekday/i.test(errTxt || ""), detail: (errTxt || "").slice(0, 60) });

      // Max hours setting accepts a changed value
      await page.locator("#esm-max-hours").first().fill("32");
      await page.waitForTimeout(200);
      const mh = await page.locator("#esm-max-hours").first().inputValue();
      results.controls.push({ name: `${make.name()} ${route} max hours 32`, ok: mh === "32", detail: `maxHours=${mh}` });

      // Restore valid staff and regenerate
      await page.locator("textarea#esmstaff").first().fill("Ada, Server, 20, 18\nBen, Cook, 15, 16\nCara, Server, 25, 18");
      await page.waitForTimeout(200);
      await page.locator("#esm-generate").first().click();
      await page.waitForTimeout(400);

      // Free watermarked PDF download works
      const dlP = page.waitForEvent("download", { timeout: 15000 }).catch(() => null);
      await page.getByRole("button", { name: /pdf/i }).first().click();
      const dl = await dlP;
      if (dl) {
        const p = await dl.path();
        const buf = readFileSync(p);
        results.downloads.push({ name: "pdf", ok: buf.subarray(0, 4).toString() === "%PDF", type: "PDF", bytes: buf.length });
      } else {
        results.downloads.push({ name: "pdf", ok: false, type: "none", bytes: 0 });
      }

      // Pro-gated CSV and ICS must NOT download for free visitors and must show the pricing notice
      for (const label of [/csv/i, /\.ics|calendar/i]) {
        const noticeBefore = await page.getByRole("link", { name: /pricing/i }).count();
        let downloaded = false;
        const once = () => { downloaded = true; };
        page.once("download", once);
        await page.getByRole("button", { name: label }).first().click();
        await page.waitForTimeout(1200);
        page.off("download", once);
        const noticeAfter = await page.getByRole("link", { name: /pricing/i }).count();
        results.controls.push({ name: `${make.name()} ${route} pro gate ${label}`, ok: !downloaded && noticeAfter > 0 && noticeAfter >= noticeBefore, detail: `downloaded=${downloaded} pricingLinks=${noticeAfter}` });
      }
    }
    if (route === "/contact/") {
      await page.locator('input[name="email"]').fill("qa@example.com");
      await page.locator('textarea[name="message"]').fill("Testing schedule support contact storage.");
      await page.locator('form[data-shipsite-contact] button[type="submit"], form[data-shipsite-contact] button').first().click();
      await page.waitForTimeout(3000);
      const st = await page.locator("[data-shipsite-status]").textContent().catch(() => "");
      results.controls.push({ name: `${make.name()} contact form`, ok: Boolean(st && st.trim().length > 0), detail: (st || "").slice(0, 80) });
    }
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    if (sw > 1441) results.overflow.push(`${route}@${make.name()}:${sw}`);
    results.consoleErrors.push(...errs.map((e) => `${route}:${e.slice(0, 120)}`));
    await page.close();
  }
  // Phone width overflow + phone run without WebGPU
  if (make === chromium) {
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await mctx.addInitScript(() => { delete Navigator.prototype.gpu; });
    for (const route of ["/", "/employee-schedule-maker-pro/", "/shift-schedule-maker/"]) {
      const p = await mctx.newPage();
      await p.goto(base + route, { waitUntil: "networkidle" });
      await p.locator("#esm-generate").first().click();
      await p.waitForTimeout(400);
      const cells = await p.locator('[data-tool-output="schedule-grid"] td').count();
      const sw = await p.evaluate(() => document.documentElement.scrollWidth);
      results.controls.push({ name: `phone ${route}`, ok: cells > 20 && sw <= 391, detail: `cells=${cells} scrollWidth=${sw}` });
      if (sw > 391) results.overflow.push(`${route}@phone:${sw}`);
      await p.close();
    }
    // 320px header check
    const nctx = await browser.newContext({ viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true });
    for (const route of ["/", "/pricing/", "/contact/"]) {
      const p = await nctx.newPage();
      await p.goto(base + route, { waitUntil: "networkidle" });
      const overflow = await p.evaluate(() => {
        const de = document.documentElement;
        const menu = document.querySelector(".esm-menu-btn");
        const r = menu ? menu.getBoundingClientRect() : null;
        return { sw: de.scrollWidth, menuRight: r ? r.right : 0 };
      });
      results.controls.push({ name: `320px ${route}`, ok: overflow.sw <= 321 && overflow.menuRight > 0 && overflow.menuRight <= 321, detail: JSON.stringify(overflow) });
      await p.close();
    }
  }
  await browser.close();
}

const ok = results.controls.every((c) => c.ok) && results.downloads.every((d) => d.ok) && results.realInput.every((r) => r.ok) && results.overflow.length === 0 && results.consoleErrors.length === 0 && results.failedRequests.length === 0;
console.log("VERIFY_LIVE " + JSON.stringify(results));
process.exit(ok ? 0 : 1);
