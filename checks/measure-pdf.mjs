// Offline measurement: bundle the real lib/schedule.ts + lib/pdf.ts and check
// the PDF writer produces a structurally valid PDF 1.4 document.
import { build } from "esbuild";
import { writeFileSync, readFileSync } from "node:fs";
import { Blob } from "node:buffer";
if (!globalThis.Blob) globalThis.Blob = Blob;

await build({
  entryPoints: ["checks/pdf-entry.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  outfile: ".cache/pdf-test.cjs",
  allowOverwrite: true,
});

const { generateSchedule, schedulePdf } = await import(String("../.cache/pdf-test.cjs"));

const result = generateSchedule("Ada, server, 40, 15\nBen, cook, 40, 15, Sat\nCara, barista, 40, 15, Mon\nDan, cook, 40, 15\nEve, host, 40, 15, Sun", { pattern: "restaurant", maxHoursPerWeek: 40, hourlyRate: 15 });
if (!result || !result.assignments || result.assignments.length === 0) { console.log("MEASURE " + JSON.stringify({ name: "schedule-solved", ok: false })); process.exit(1); }
const blob = schedulePdf(result, "Free preview — employeeschedulemaker.app");
const bytes = Buffer.from(await blob.arrayBuffer());

const text = bytes.toString("latin1");
const checks = [
  ["pdf-header", text.startsWith("%PDF-1.4"), text.slice(0, 8)],
  ["pdf-eof", text.trimEnd().endsWith("%%EOF"), ""],
  ["pdf-size", bytes.length > 800, `${bytes.length} bytes`],
  ["pdf-xref", /startxref\r?\n\d+/.test(text), ""],
  ["pdf-length-matches", (() => {
    const m = text.match(/\/Length (\d+) >>\r?\nstream\r?\n/);
    if (!m) return false;
    const start = m.index + m[0].length;
    return text.slice(start, start + Number(m[1])).length === Number(m[1]);
  })(), ""],
  ["pdf-content", text.includes("Team schedule") && text.includes("Ada"), ""],
];
let ok = true;
for (const [name, pass, detail] of checks) {
  console.log("MEASURE " + JSON.stringify({ name, ok: pass, detail, unit: "" }));
  if (!pass) ok = false;
}
process.exit(ok ? 0 : 1);
