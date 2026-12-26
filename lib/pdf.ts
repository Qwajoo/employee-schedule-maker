// A small, dependency-free PDF writer: the schedule's printable sheet is
// built in the visitor's browser, deterministically, with no network call.
// Output is a valid PDF 1.4 document (Helvetica, WinAnsi) starting "%PDF".

import type { ScheduleResult } from "@/lib/schedule";

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 40;

function esc(s: string): string {
  return s
    .split("")
    .map((c) => {
      const code = c.charCodeAt(0);
      if (c === "—" || c === "–") return "-";
      if (c === "’" || c === "‘") return "'";
      if (c === "“" || c === "”") return '"';
      if (code > 255) return "?";
      return c;
    })
    .join("")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

type Op = string;
type Drawing = { ops: Op[] };

function drawText(d: Drawing, x: number, y: number, size: number, s: string, bold = false, gray = false) {
  const font = bold ? "/F2" : "/F1";
  const color = gray ? "0.45 0.45 0.45 rg " : "0.12 0.17 0.23 rg ";
  d.ops.push(`BT ${color}${font} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`);
}

function drawRect(d: Drawing, x: number, y: number, w: number, h: number, rgb: [number, number, number]) {
  d.ops.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} rg ${x} ${y} ${w} ${h} re f`);
}

function strokeRect(d: Drawing, x: number, y: number, w: number, h: number) {
  d.ops.push(`0.55 0.58 0.62 RG 0.6 w ${x} ${y} ${w} ${h} re S`);
}

/** Builds the printable PDF for one generated schedule week. */
export function schedulePdf(result: ScheduleResult, watermark: string): Blob {
  const d: Drawing = { ops: [] };
  const y0 = PAGE_H - MARGIN - 10;

  drawText(d, MARGIN, y0, 16, "Team schedule — this week", true);

  // Week grid
  const shiftColW = 104;
  const gridX = MARGIN;
  const dayW = (PAGE_W - 2 * MARGIN - shiftColW) / 7;
  const headerY = y0 - 34;
  const rowH = 26;
  const gridTop = headerY - 6;
  const gridH = rowH * result.shifts.length;
  drawRect(d, gridX, gridTop - gridH, PAGE_W - 2 * MARGIN, gridH + 6, [0.96, 0.97, 0.98]);

  const dayShort = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  dayShort.forEach((day, i) => {
    drawText(d, gridX + shiftColW + i * dayW + 6, headerY, 9, day, true);
  });
  drawText(d, gridX + 6, headerY, 9, "Shift", true);

  result.shifts.forEach((shift, s) => {
    const rowY = headerY - rowH * (s + 1);
    drawText(d, gridX + 6, rowY + 8, 8, shift.label, true);
    result.days.forEach((_, day) => {
      const a = result.assignments.find((as) => as.day === day && as.shiftIndex === s);
      const cellX = gridX + shiftColW + day * dayW;
      if (a && a.staffIndex !== null) {
        drawRect(d, cellX, rowY - 4, dayW - 2, rowH - 2, [0.88, 0.92, 0.98]);
        const name = result.staff[a.staffIndex].name.slice(0, 9);
        drawText(d, cellX + 4, rowY + 6, 8, name);
      } else if (a) {
        drawText(d, cellX + 4, rowY + 6, 8, "Open", false, true);
      } else {
        drawText(d, cellX + 4, rowY + 6, 8, "-", false, true);
      }
    });
  });
  result.days.forEach((_, i) => {
    strokeRect(d, gridX + shiftColW + i * dayW, gridTop - gridH, dayW, gridH + 6);
  });
  strokeRect(d, gridX, gridTop - gridH, shiftColW, gridH + 6);

  // Hours + cost table
  let y = gridTop - gridH - 34;
  drawText(d, MARGIN, y, 12, "Hours and estimated cost", true);
  y -= 22;
  const cols = [0, 130, 220, 280, 350, 470];
  const head = ["Person", "", "Shifts", "Hours", "Est. cost"];
  head.forEach((h, i) => h && drawText(d, MARGIN + cols[i], y, 9, h, true));
  result.hours.forEach((p) => {
    y -= 18;
    drawText(d, MARGIN + cols[0], y, 10, p.name.slice(0, 18));
    drawText(d, MARGIN + cols[2], y, 10, String(p.shifts));
    drawText(d, MARGIN + cols[3], y, 10, `${p.hours}h${p.overtime > 0 ? ` (+${p.overtime}h OT)` : ""}`);
    drawText(d, MARGIN + cols[4], y, 10, `$${p.cost.toFixed(2)}`);
  });

  drawText(d, MARGIN, MARGIN, 8, watermark, false, true);

  const content = d.ops.join("\n");
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((off) => {
    pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return new Blob([bytes], { type: "application/pdf" });
}
