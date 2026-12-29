"use client";

// Client-side weekly roster solver. Computes in-browser with no network call.
// DOM contract: data-tool-input="staff" (lines: Name, Role, MaxHours, Rate, DaysOff),
// data-tool-input="weeks", #esm-generate (data-tool-action="generate"),
// data-tool-output="schedule-grid", root data-state ("preview" before a run,
// "working" during solve, then "success" or "error"). Legacy pipe-paste textarea
// keeps id/name/data-tool-input "esmstaff" inside folded <details>.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAccount } from "../AccountArea";
import {
  PATTERNS,
  DEFAULT_OPTIONS,
  generateScheduleFromStaff,
  sampleStaff,
  staffToText,
  parseStaff,
  type PatternId,
  type StaffMember,
  type ScheduleResult,
} from "@/lib/schedule";
import { schedulePdf } from "@/lib/pdf";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

const FREE_ROW_LIMIT = 5;
const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const usd = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n: number) => `$${usd.format(n)}`;

const ICS_BASE_MONDAY = () => {
  const now = new Date();
  const day = (now.getDay() + 6) % 7;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - day);
};
function pad(n: number) { return String(n).padStart(2, "0"); }
function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
function csvEscape(value: string) { return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value; }
function csvOf(result: ScheduleResult) {
  const lines: string[] = [];
  lines.push(["Shift", ...DAY_SHORT].map(csvEscape).join(","));
  result.shifts.forEach((shift, s) => {
    const cells = DAY_SHORT.map((_, day) => {
      const a = result.assignments.find((as) => as.day === day && as.shiftIndex === s);
      return a && a.staffIndex !== null ? result.staff[a.staffIndex].name : "";
    });
    lines.push([`${shift.label} (${shift.start}-${shift.end})`, ...cells].map(csvEscape).join(","));
  });
  lines.push("");
  lines.push(["Person", "Role", "Shifts", "Hours", "Overtime", "Est. cost"].map(csvEscape).join(","));
  result.hours.forEach((p) => {
    lines.push([p.name, p.role, String(p.shifts), `${p.hours} h`, `${p.overtime} h`, money(p.cost)].map(csvEscape).join(","));
  });
  return lines.join("\n");
}
function icsOf(result: ScheduleResult) {
  const monday = ICS_BASE_MONDAY();
  const stamp = (dayOffset: number, time: string, addDays = 0) => {
    const d = new Date(monday);
    d.setDate(d.getDate() + dayOffset + addDays);
    const [h, m] = time.split(":").map(Number);
    d.setHours(h, m, 0, 0);
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  };
  const out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Employee Schedule Maker//Schedule//EN", "CALSCALE:GREGORIAN"];
  let n = 0;
  result.shifts.forEach((shift, s) => {
    result.assignments.filter((a) => a.shiftIndex === s && a.staffIndex !== null).forEach((a) => {
      const crosses = Number(shift.end.split(":")[0]) <= Number(shift.start.split(":")[0]);
      n += 1;
      out.push("BEGIN:VEVENT", `UID:esm-${n}-${a.day}-${s}@employeeschedulemaker.app`, `SUMMARY:${shift.label} - ${result.staff[a.staffIndex as number].name}`, `DTSTART:${stamp(a.day, shift.start)}`, `DTEND:${stamp(a.day, shift.end, crosses ? 1 : 0)}`, "END:VEVENT");
    });
  });
  out.push("END:VCALENDAR");
  return out.join("\r\n");
}

export default function ScheduleTool({ strings: t }: { strings: UiStrings }) {
  const initialSample = useMemo(() => sampleStaff(), []);
  const [rows, setRows] = useState<StaffMember[]>(initialSample);
  const [staffText, setStaffText] = useState(() => staffToText(initialSample));
  const [pipeText, setPipeText] = useState(() => initialSample.map((s) => `${s.name} | ${s.role} | ${s.daysOff.length ? s.daysOff.map((d) => DAY_SHORT[d]).join(", ") : "-"}`).join("\n"));
  const [pattern, setPattern] = useState<PatternId>(DEFAULT_OPTIONS.pattern);
  const [maxHours, setMaxHours] = useState(DEFAULT_OPTIONS.maxHoursPerWeek);
  const [rate, setRate] = useState(DEFAULT_OPTIONS.hourlyRate);
  const [weeks, setWeeks] = useState(1);
  const [pasteIssues, setPasteIssues] = useState<string[]>([]);
  const [hasRun, setHasRun] = useState(false);
  const [working, setWorking] = useState(false);
  const [announce, setAnnounce] = useState("");

  useEffect(() => {
    if (document.activeElement?.id !== "esm-staff-lines") setStaffText(staffToText(rows));
    if (document.activeElement?.id !== "esmstaff") {
      setPipeText(rows.map((s) => `${s.name} | ${s.role} | ${s.daysOff.length ? s.daysOff.map((d) => DAY_SHORT[d]).join(", ") : "-"}`).join("\n"));
    }
  }, [rows]);

  const effectiveRows = useMemo(() => rows.map((r) => ({
    ...r,
    maxHours: r.maxHours ?? maxHours,
    rate: r.rate ?? rate,
  })), [rows, maxHours, rate]);

  const result = useMemo(
    () => generateScheduleFromStaff(effectiveRows, { pattern, maxHoursPerWeek: maxHours, hourlyRate: rate }),
    [effectiveRows, pattern, maxHours, rate],
  );

  const runError = working ? "" : pasteIssues.length > 0
    ? pasteIssues[0]
    : hasRun && rows.length === 0
      ? t.errorNoStaff
      : hasRun && result.checks.unfilled > 0
        ? `Not enough available staff: ${result.checks.unfilled} shifts are unfilled within the weekly hour caps. Add staff or raise max hours (or trim shifts) to cover every shift.`
        : "";

  const rootState = working ? "working" : runError || pasteIssues.length > 0 ? "error" : hasRun ? "success" : "preview";

  const applyStaffText = (text: string) => {
    setStaffText(text);
    const parsed = parseStaff(text, rate);
    setPasteIssues(parsed.issues);
    if (parsed.staff.length > 0 || text.trim() === "") setRows(parsed.staff.slice(0, FREE_ROW_LIMIT));
  };

  const onPipeChange = (text: string) => {
    setPipeText(text);
    const normalised = text.replace(/[\u2010-\u2015\u2212]/g, "-");
    // Pipe lines: Name | Role | DaysOff (| MaxHours | Rate optional)
    const converted = normalised.split(/\r?\n/).map((ln) => {
      if (!ln.includes("|")) return ln;
      const f = ln.split("|").map((s) => s.trim());
      if (f.length <= 3) {
        return `${f[0] || ""}, ${f[1] || "Staff"}, ${maxHours}, ${rate}${f[2] && f[2] !== "-" ? ", " + f[2] : ""}`;
      }
      return `${f[0] || ""}, ${f[1] || "Staff"}, ${f[3] || maxHours}, ${f[4] || rate}${f[2] && f[2] !== "-" ? ", " + f[2] : ""}`;
    }).join("\n");
    const parsed = parseStaff(converted, rate);
    setPasteIssues(parsed.issues);
    if (parsed.staff.length > 0 || text.trim() === "") setRows(parsed.staff.slice(0, FREE_ROW_LIMIT));
  };

  const generate = () => {
    setErrorlessGenerate();
  };
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);
  function setErrorlessGenerate() {
    if (pasteIssues.length > 0 || rows.length === 0) {
      setHasRun(true);
      setWorking(false);
      const msg = pasteIssues[0] || t.errorNoStaff;
      setAnnounce(msg);
      return;
    }
    setWorking(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setWorking(false);
      setHasRun(true);
      const r = generateScheduleFromStaff(effectiveRows, { pattern, maxHoursPerWeek: maxHours, hourlyRate: rate });
      setAnnounce(formatMessage(t.resultAnnounce, { conflicts: r.checks.conflicts, overtime: r.checks.overtimeHours, unfilled: r.checks.unfilled }));
    }, 160);
  }

  const exportPdf = () => {
    try { download(schedulePdf(result, t.printWatermark), "employee-schedule.pdf"); }
    catch { setAnnounce(t.pdfError); }
  };
  const account = useAccount();
  const isPro = account.status === "signed-in" && account.plan === "pro" && Boolean(account.subscription);
  const [exportNotice, setExportNotice] = useState(false);
  const [exportError, setExportError] = useState("");

  const exportCsv = () => {
    if (!isPro) { setExportNotice(true); return; }
    try { download(new Blob([csvOf(result)], { type: "text/csv;charset=utf-8" }), "employee-schedule.csv"); setExportError(""); setExportNotice(false); }
    catch { setExportError(t.exportError); }
  };
  const exportIcs = () => {
    if (!isPro) { setExportNotice(true); return; }
    try { download(new Blob([icsOf(result)], { type: "text/calendar;charset=utf-8" }), "employee-schedule.ics"); setExportError(""); setExportNotice(false); }
    catch { setExportError(t.exportError); }
  };

  const totalHours = result.hours.reduce((sum, p) => sum + p.hours, 0);
  const totalCost = result.hours.reduce((sum, p) => sum + p.cost, 0);
  const totalOvertime = result.hours.reduce((sum, p) => sum + p.overtime, 0);

  return (
    <div
      className="esm-tool"
      data-capability="weekly-roster-solver"
      data-operation="tool-spec"
      data-state={rootState}
      data-has-run={hasRun ? "true" : "false"}
    >
      <div className="esm-tabs" role="group" aria-label={t.patternLabel}>
        {PATTERNS.map((p) => (
          <button key={p.id} id={`esm-pattern-${p.id}`} name={`esm-pattern-${p.id}`} type="button" className={`esm-tab${pattern === p.id ? " esm-tab-active" : ""}`} aria-pressed={pattern === p.id} onClick={() => { setPattern(p.id); }}>
            {p.label}
          </button>
        ))}
      </div>
      <p className="esm-hint">{t.patternHint}</p>

      <div className="esm-staff-main">
        <label className="esm-field" htmlFor="esm-staff-lines">
          <span className="esm-field-label">{t.staffLabel}</span>
          <textarea
            id="esm-staff-lines"
            name="staff"
            data-tool-input="staff"
            className="esm-textarea"
            rows={5}
            value={staffText}
            onChange={(e) => applyStaffText(e.target.value)}
          />
        </label>
        <p className="esm-hint">One person per line: Name, Role, Max hours, Rate, Days off (optional, e.g. Tue). Free covers up to 5 staff for 1 week.</p>
        <div className="esm-options-inline">
          <label className="esm-field" htmlFor="weeks">
            <span className="esm-field-label">Weeks</span>
            <input id="weeks" name="weeks" data-tool-input="weeks" className="esm-input" type="number" min={1} max={52} value={weeks} onChange={(e) => setWeeks(Math.max(1, Math.min(52, Number(e.target.value) || 1)))} />
          </label>
          <div className="esm-row-actions">
            <button type="button" className="esm-button-quiet esm-pointer" onClick={() => { const s = sampleStaff(); setPasteIssues([]); setRows(s); }}>{t.resetToSample}</button>
            <button type="button" className="esm-button-quiet esm-pointer" onClick={() => { setPasteIssues([]); setRows([]); setStaffText(""); }}>{t.clearAll}</button>
          </div>
        </div>
        {weeks > 1 ? <p className="esm-note">Free solves 1 week at a time; Pro covers up to 52 weeks in one run.</p> : null}
      </div>

      <details className="esm-more">
        <summary>{t.optionsOpen}</summary>
        <div className="esm-more-grid">
          <label className="esm-field">
            <span className="esm-field-label">{t.maxHoursLabel}</span>
            <input id="esm-max-hours" name="esm-max-hours" className="esm-input" type="number" min={1} max={80} value={maxHours} onChange={(e) => setMaxHours(Math.max(1, Math.min(80, Number(e.target.value) || 1)))} />
          </label>
          <label className="esm-field">
            <span className="esm-field-label">{t.rateLabel}</span>
            <input id="esm-rate" name="esm-rate" className="esm-input" type="number" min={0} step="0.5" value={rate} onChange={(e) => setRate(Math.max(0, Number(e.target.value) || 0))} />
          </label>
        </div>
        <details className="esm-paste">
          <summary>{t.pasteTitle}</summary>
          <label className="esm-field" htmlFor="esmstaff">
            <span className="esm-field-label">{t.staffLabel}</span>
            <textarea id="esmstaff" name="esmstaff" className="esm-textarea" data-tool-input="esmstaff" rows={5} value={pipeText} onChange={(e) => onPipeChange(e.target.value)} />
          </label>
          <p className="esm-hint">Pipe format: Name | Role | Days off (e.g. Mon, Wed or -).</p>
        </details>
      </details>

      {pasteIssues.length > 0 ? (
        <p className="esm-error" role="alert" data-tool-error>{pasteIssues[0]}</p>
      ) : null}

      <button type="button" id="esm-generate" name="esm-generate" className="esm-button-primary esm-generate" data-jtbd-action="generate-schedule" data-tool-action="generate" onClick={generate}>
        {rows.length === 0 ? t.generateNotReady : t.generateReady}
      </button>
      {working ? (
        <div className="esm-working" role="status" aria-live="polite">
          <p>Building the weekly roster from availability and hour caps…</p>
          <div className="esm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={50} aria-label="Solving schedule"><span style={{ width: "50%" }} /></div>
        </div>
      ) : null}
      <p className="esm-sr" role="status" aria-live="polite">{announce}</p>

      <div className="esm-result" data-tool-output="schedule-grid" data-state={runError ? "error" : hasRun ? "result" : "preview"}>
        <h2 className="esm-result-heading">{t.resultHeading}</h2>
        <p className="esm-summary-line">
          Total {totalHours} h · Est. cost {money(totalCost)} · {result.staff.length} staff
        </p>
        {runError ? (
          <p className="esm-error" role="alert" data-tool-error>{runError}</p>
        ) : null}
        {rows.length > FREE_ROW_LIMIT ? <p className="esm-note">{t.freeRowsNote}</p> : null}

        <div className="esm-scroll">
          <table className="esm-grid">
            <thead>
              <tr>
                <th scope="col" className="esm-grid-shift-col">{t.patternLabel}</th>
                {DAY_SHORT.map((day) => <th scope="col" key={day}>{day}</th>)}
              </tr>
            </thead>
            <tbody>
              {result.shifts.map((shift, s) => (
                <tr key={shift.label}>
                  <th scope="row" className="esm-grid-shift">{shift.label}<span className="esm-grid-time">{shift.start}–{shift.end}</span></th>
                  {DAY_SHORT.map((_, day) => {
                    const a = result.assignments.find((as) => as.day === day && as.shiftIndex === s);
                    const filled = a && a.staffIndex !== null;
                    return <td key={day} className={`esm-cell esm-shift-${s % 3}${filled ? "" : " esm-cell-open"}`}>{filled ? result.staff[a!.staffIndex as number].name : t.unfilledCell}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <details className="esm-hours-fold" open>
          <summary>{t.hoursHeading} — {t.totalLabel}: {totalHours} h · {money(totalCost)} · {t.colOvertime}: {totalOvertime} h</summary>
          <div className="esm-scroll">
            <table className="esm-hours">
              <thead>
                <tr><th scope="col">{t.colName}</th><th scope="col">{t.colRole}</th><th scope="col">{t.colShifts}</th><th scope="col">{t.colHours}</th><th scope="col">{t.colOvertime}</th><th scope="col">{t.colCost}</th></tr>
              </thead>
              <tbody>
                {result.hours.map((p) => (
                  <tr key={p.name}><th scope="row">{p.name}</th><td>{p.role}</td><td>{p.shifts}</td><td>{p.hours} h</td><td className={p.overtime > 0 ? "esm-overtime" : undefined}>{p.overtime} h</td><td>{money(p.cost)}</td></tr>
                ))}
              </tbody>
              <tfoot>
                <tr><th scope="row" colSpan={3}>{t.totalLabel}</th><td>{totalHours} h</td><td>{totalOvertime} h</td><td>{money(totalCost)}</td></tr>
              </tfoot>
            </table>
          </div>
        </details>

        <p className="esm-checks">{formatMessage(t.checksLine, { conflicts: result.checks.conflicts, overtime: result.checks.overtimeHours, unfilled: result.checks.unfilled })}</p>
        <p className="esm-note">{t.exampleCredit}</p>

        <div className="esm-exports">
          <button type="button" id="esm-free-pdf" className="esm-button-secondary esm-pointer" onClick={exportPdf}>{t.printExport}</button>
          <button type="button" className="esm-button-secondary esm-pointer" onClick={exportCsv}>{isPro ? t.csvExport : t.csvExportPro}</button>
          <button type="button" className="esm-button-secondary esm-pointer" onClick={exportIcs}>{isPro ? t.icsExport : t.icsExportPro}</button>
          <p className="esm-note esm-feedback">Schedule sorted? <a href="/contact/">Tell us how it went</a> — feedback shapes what we improve next.</p>
        </div>
        {exportNotice && !isPro ? (
          <p className="esm-note" role="status" data-export-pro-notice="">
            {t.proExportNotice}{" "}
            <a href="#esm-free-pdf">{t.proExportFreeAction}</a>{" · "}
            <Link href="/pricing/" data-shipsite-cta="see-pro-plans">{t.proExportLink}</Link>
          </p>
        ) : null}
        {exportError ? <p className="esm-note esm-error" role="alert">{exportError}</p> : null}
        <p className="esm-note">{t.printNote}</p>
      </div>
    </div>
  );
}
