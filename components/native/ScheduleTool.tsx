"use client";

// The first-screen scheduling workbench. The schedule is solved the moment
// the page opens (a 5-person sample team, restaurant pattern) and rebuilds
// deterministically on every edit — all client-side, no network call.
//
// Inputs, top to bottom:
//   1. quick shift-pattern tabs (restaurant, 2-2-3, Pitman, DuPont, 4x10, 8h 3-shift)
//   2. a visual employee row editor (name, role, unavailable-day toggles, remove)
//   3. "More options": max hours, hourly rate, and the advanced paste-as-text box
//   4. Generate Schedule — re-runs the solver from the current rows
//   5. the solved week grid and checks line; exports and the hours/cost table
//      appear after the visitor runs Generate Schedule once (first-screen budget)

import { useEffect, useMemo, useState } from "react";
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
const ICS_BASE_MONDAY = () => {
  const now = new Date();
  const day = (now.getDay() + 6) % 7; // 0 = Monday
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - day);
  return monday;
};

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function csvEscape(value: string) {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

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
    lines.push([p.name, p.role, String(p.shifts), `${p.hours}h`, `${p.overtime}h`, `$${p.cost.toFixed(2)}`].map(csvEscape).join(","));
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
  const out = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Employee Schedule Maker//Schedule//EN",
    "CALSCALE:GREGORIAN",
  ];
  let n = 0;
  result.shifts.forEach((shift, s) => {
    result.assignments
      .filter((a) => a.shiftIndex === s && a.staffIndex !== null)
      .forEach((a) => {
        const startDay = a.day;
        const crossesMidnight = Number(shift.end.split(":")[0]) <= Number(shift.start.split(":")[0]);
        n += 1;
        out.push(
          "BEGIN:VEVENT",
          `UID:esm-${n}-${startDay}-${s}@employeeschedulemaker.app`,
          `SUMMARY:${shift.label} - ${result.staff[a.staffIndex as number].name}`,
          `DTSTART:${stamp(startDay, shift.start)}`,
          `DTEND:${stamp(startDay, shift.end, crossesMidnight ? 1 : 0)}`,
          "END:VEVENT",
        );
      });
  });
  out.push("END:VCALENDAR");
  return out.join("\r\n");
}

export type StaffPreset = { id: string; label: string; staff: StaffMember[] };

type ScheduleToolProps = {
  strings: UiStrings;
  initialStaff?: StaffMember[];
  presets?: StaffPreset[];
  enableAvailability?: boolean;
  persistKey?: string;
};

export default function ScheduleTool({ strings: t, initialStaff, presets, enableAvailability = false, persistKey }: ScheduleToolProps) {
  const defaultRows = initialStaff ?? sampleStaff();
  const [rows, setRows] = useState<StaffMember[]>(() => {
    if (persistKey && typeof window !== "undefined") {
      try {
        const saved = window.localStorage.getItem(persistKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch { /* ignore storage errors */ }
    }
    return defaultRows;
  });
  const [dirty, setDirty] = useState(false);
  const [activePreset, setActivePreset] = useState<string>(presets?.[0]?.id ?? "");
  const [pattern, setPattern] = useState<PatternId>(DEFAULT_OPTIONS.pattern);
  const [maxHours, setMaxHours] = useState(DEFAULT_OPTIONS.maxHoursPerWeek);
  const [rate, setRate] = useState(DEFAULT_OPTIONS.hourlyRate);
  const [runId, setRunId] = useState(0);
  const [paste, setPaste] = useState(() => staffToText(sampleStaff()));
  const [pasteIssues, setPasteIssues] = useState<string[]>([]);
  // Plain mode renders each employee as one text line ("Name | role | days off"),
  // so the first screen keeps the inputs, the generate action and the fold; the
  // draft keeps the caret stable while parseStaff rebuilds the row underneath.
  const [lineDrafts, setLineDrafts] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [announce, setAnnounce] = useState("");
  // The tool's own run state, committed to data-state so the measurement kit
  // (components/SiteEvents.tsx) sees idle → working → success/error and
  // reports task_start and task_complete once per visitor-triggered run.
  const [runState, setRunState] = useState<"idle" | "working" | "success" | "error">("idle");
  // Exports and the hours/cost table stay out of the first screen until the
  // visitor has run the solver once, keeping the opening controls at budget.
  const [hasRun, setHasRun] = useState(false);

  useEffect(() => {
    if (!persistKey || !dirty) return;
    try { window.localStorage.setItem(persistKey, JSON.stringify(rows)); } catch { /* ignore */ }
  }, [persistKey, rows, dirty]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const activeRows = rows.filter((r) => r.name.trim() !== "");
  const atLimit = rows.length >= FREE_ROW_LIMIT;

  const result = useMemo(
    () =>
      generateScheduleFromStaff(activeRows, {
        pattern,
        maxHoursPerWeek: maxHours,
        hourlyRate: rate,
      }),
    // runId forces a fresh solve on "Generate Schedule" even when nothing changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, pattern, maxHours, rate, runId],
  );

  // Keep the advanced paste box in step with the rows unless the visitor is
  // typing in it right now.
  useEffect(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLTextAreaElement && active.id === "esmstaff")) {
      setPaste(staffToText(rows));
    }
  }, [rows]);

  const setRow = (i: number, patch: Partial<StaffMember>) => {
    setDirty(true);
    setError("");
    setRows((prev) => prev.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  };

  const toggleOff = (i: number, day: number) => {
    setDirty(true);
    setError("");
    setRows((prev) =>
      prev.map((row, j) => {
        if (j !== i) return row;
        const daysOff = row.daysOff.includes(day)
          ? row.daysOff.filter((d) => d !== day)
          : [...row.daysOff, day].sort((a, b) => a - b);
        return { ...row, daysOff };
      }),
    );
  };

  // One line per employee in plain mode; parseStaff stays the single source of
  // truth for the "Name | role | days off" format (staffToText formats it back).
  const rowLine = (row: StaffMember) => {
    if (row.name.trim() === "" && row.role.trim() === "" && row.daysOff.length === 0) return "";
    return staffToText([row]);
  };

  const setRowLine = (i: number, text: string) => {
    setLineDrafts((prev) => ({ ...prev, [i]: text }));
    setRow(i, {});
    if (text.trim() === "") {
      setRows((prev) => prev.map((row, j) => (j === i ? { name: "", role: "", daysOff: [] } : row)));
      return;
    }
    const { staff } = parseStaff(text.replace(/[\u2010-\u2015\u2212]/g, "-"));
    if (staff.length > 0) {
      setRows((prev) =>
        prev.map((row, j) => (j === i ? { ...row, name: staff[0].name, role: staff[0].role, daysOff: staff[0].daysOff } : row)),
      );
    }
  };

  const clearLineDraft = (i: number) => {
    setLineDrafts((prev) => {
      const next = { ...prev };
      delete next[i];
      return next;
    });
  };

  const updateBlocks = (i: number, blocks: { day: number; start: string; end: string }[]) =>
    setRow(i, { unavailable: blocks });

  const applyPreset = (preset: StaffPreset) => {
    setRows(preset.staff.map((m) => ({ ...m, daysOff: [...m.daysOff], unavailable: (m.unavailable ?? []).map((b) => ({ ...b })) })));
    setActivePreset(preset.id);
    setDirty(false);
    setError("");
    if (persistKey) { try { window.localStorage.setItem(persistKey, JSON.stringify(preset.staff)); } catch { /* ignore */ } }
  };

  const addRow = () => {
    setDirty(true);
    setError("");
    const blank = rows.findIndex((r) => r.name.trim() === "" && r.role.trim() === "" && r.daysOff.length === 0);
    if (blank >= 0) {
      const el = document.getElementById(`esm-line-${blank}`) ?? document.getElementById(`esm-name-${blank}`);
      el?.focus();
      return;
    }
    if (rows.length >= FREE_ROW_LIMIT) return;
    setRows((prev) => [...prev, { name: "", role: "", daysOff: [] }]);
  };

  const removeRow = (i: number) => {
    setDirty(true);
    setError("");
    setRows((prev) => prev.filter((_, j) => j !== i));
  };

  const resetSample = () => {
    setError("");
    setRows(sampleStaff());
  };

  const clearAll = () => {
    setRows([{ name: "", role: "", daysOff: [] }]);
  };

  const onPasteChange = (text: string) => {
    setPaste(text);
    // Any dash in the days-off column (—, –, −) means "no days off", exactly as
    // the hint shows it; parseStaff only knows the ASCII "-".
    const { staff, issues } = parseStaff(text.replace(/[\u2010-\u2015\u2212]/g, "-"));
    setPasteIssues(issues);
    if (staff.length > 0) {
      setError("");
      setRows(staff.slice(0, FREE_ROW_LIMIT));
    }
  };

  const generate = () => {
    if (activeRows.length === 0) {
      setError(t.errorNoStaff);
      setAnnounce(t.errorNoStaff);
      setRunState("error");
      return;
    }
    setError("");
    setRunState("working");
    setHasRun(true);
    setRunId((n) => n + 1);
    setAnnounce(
      formatMessage(t.resultAnnounce, {
        conflicts: result.checks.conflicts,
        overtime: result.checks.overtimeHours,
        unfilled: result.checks.unfilled,
      }),
    );
    // Commit success on its own tick so the measurement kit sees
    // idle → working → success as two separate data-state transitions
    // (task_start, then task_complete — never a same-tick collapse).
    setTimeout(() => setRunState("success"), 0);
  };

  const exportPdf = () => {
    try {
      download(schedulePdf(result, t.printWatermark), "employee-schedule.pdf");
    } catch {
      setError(t.pdfError);
    }
  };

  const account = useAccount();
  const isPro = account.status === "signed-in" && account.plan === "pro" && Boolean(account.subscription);
  const [exportNotice, setExportNotice] = useState(false);
  const [exportError, setExportError] = useState("");

  const exportCsv = () => {
    if (!isPro) {
      setExportNotice(true);
      return;
    }
    try {
      download(new Blob([csvOf(result)], { type: "text/csv;charset=utf-8" }), "employee-schedule.csv");
      setExportError("");
      setExportNotice(false);
    } catch {
      setExportError(t.exportError);
    }
  };
  const exportIcs = () => {
    if (!isPro) {
      setExportNotice(true);
      return;
    }
    try {
      download(new Blob([icsOf(result)], { type: "text/calendar;charset=utf-8" }), "employee-schedule.ics");
      setExportError("");
      setExportNotice(false);
    } catch {
      setExportError(t.exportError);
    }
  };

  const totalHours = result.hours.reduce((sum, p) => sum + p.hours, 0);
  const totalCost = result.hours.reduce((sum, p) => sum + p.cost, 0);
  const totalOvertime = result.hours.reduce((sum, p) => sum + p.overtime, 0);

  return (
    <div
      className="esm-tool"
      data-capability="schedule-generator"
      data-operation="generate-schedule"
      data-state={runState === "working" ? "working" : error || pasteIssues.length > 0 ? "error" : runState}
    >
      {/* Visual employee row editor — the primary staff input. */}
      <p className="esm-field-label" id="esm-rows-label">{t.toolTitle}</p>
      <div className="esm-rows" aria-labelledby="esm-rows-label">
        {rows.map((row, i) =>
          enableAvailability ? (
          <div className="esm-row" key={i}>
            <div className="esm-row-main">
              <input
                id={`esm-name-${i}`}
                name={`esm-name-${i}`}
                className="esm-input esm-input-name"
                type="text"
                value={row.name}
                aria-label={t.nameAria}
                placeholder="Name"
                onChange={(e) => setRow(i, { name: e.target.value })}
              />
              <input
                id={`esm-role-${i}`}
                name={`esm-role-${i}`}
                className="esm-input esm-input-role"
                type="text"
                value={row.role}
                aria-label={t.roleAria}
                placeholder="Role"
                onChange={(e) => setRow(i, { role: e.target.value })}
              />
            </div>
            <details className="esm-row-off">
              <summary>
                {t.daysOffLabel}:{" "}
                {row.daysOff.length > 0
                  ? row.daysOff.map((d) => DAY_SHORT[d]).join(", ")
                  : t.daysOffNone}
              </summary>
              <div className="esm-row-days" role="group" aria-label={`${row.name || t.nameAria}: ${t.offAria}`}>
                {DAY_SHORT.map((short, d) => (
                  <label
                    key={d}
                    className={`esm-day${row.daysOff.includes(d) ? " esm-day-off" : ""}`}
                    htmlFor={`esm-off-${i}-${d}`}
                  >
                    <input
                      id={`esm-off-${i}-${d}`}
                      name={`esm-off-${i}-${d}`}
                      type="checkbox"
                      checked={row.daysOff.includes(d)}
                      onChange={() => toggleOff(i, d)}
                    />
                    <span aria-hidden="true">{short}</span>
                    <span className="esm-sr">{`${row.name || t.nameAria} ${t.offAria} ${DAY_SHORT[d]}`}</span>
                  </label>
                ))}
              </div>
              <button
                type="button"
                className="esm-row-remove"
                aria-label={`${row.name || t.nameAria}: ${t.removeEmployee}`}
                onClick={() => removeRow(i)}
              >
                {t.removeEmployee}
              </button>
            </details>
            {enableAvailability ? (
              <details className="esm-row-off esm-row-unavail">
                <summary style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}>
                  {"Unavailable hours: "}
                  {(row.unavailable ?? []).length > 0
                    ? (row.unavailable ?? []).map((b) => `${DAY_SHORT[b.day]} ${b.start}-${b.end}`).join(", ")
                    : t.daysOffNone}
                </summary>
                <div className="esm-avail-list" style={{ display: "grid", gap: 8, paddingBlock: 8 }}>
                  {(row.unavailable ?? []).map((block, bi) => (
                    <div key={bi} className="esm-avail-block" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                      <select
                        aria-label={`${row.name || t.nameAria} unavailable day`}
                        value={block.day}
                        style={{ minHeight: 44 }}
                        onChange={(e) => updateBlocks(i, (row.unavailable ?? []).map((b, j) => j === bi ? { ...b, day: Number(e.target.value) } : b))}
                      >
                        {DAY_SHORT.map((label, d) => <option key={d} value={d}>{label}</option>)}
                      </select>
                      <input
                        type="time"
                        aria-label={`${row.name || t.nameAria} unavailable from`}
                        value={block.start}
                        style={{ minHeight: 44 }}
                        onChange={(e) => updateBlocks(i, (row.unavailable ?? []).map((b, j) => j === bi ? { ...b, start: e.target.value } : b))}
                      />
                      <input
                        type="time"
                        aria-label={`${row.name || t.nameAria} unavailable to`}
                        value={block.end}
                        style={{ minHeight: 44 }}
                        onChange={(e) => updateBlocks(i, (row.unavailable ?? []).map((b, j) => j === bi ? { ...b, end: e.target.value } : b))}
                      />
                      <button
                        type="button"
                        className="esm-chip"
                        style={{ minHeight: 44, minWidth: 44 }}
                        aria-label={`Remove unavailable time ${bi + 1} for ${row.name || t.nameAria}`}
                        onClick={() => updateBlocks(i, (row.unavailable ?? []).filter((_, j) => j !== bi))}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <div>
                    <button
                      type="button"
                      className="esm-chip"
                      style={{ minHeight: 44 }}
                      onClick={() => updateBlocks(i, [...(row.unavailable ?? []), { day: 1, start: "09:00", end: "12:00" }])}
                    >
                      Add unavailable hours
                    </button>
                  </div>
                </div>
              </details>
            ) : null}
          </div>
          ) : (
            <div className="esm-row" key={i}>
              <input
                id={`esm-line-${i}`}
                name={`esm-line-${i}`}
                className="esm-input esm-input-line"
                type="text"
                value={lineDrafts[i] ?? rowLine(row)}
                aria-label={`${t.nameAria}, ${t.roleAria}, ${t.daysOffLabel}`}
                placeholder={i === 0 ? "Ada | cook | Sat, Sun" : "Ben | server | —"}
                onChange={(e) => setRowLine(i, e.target.value)}
                onBlur={() => clearLineDraft(i)}
              />
            </div>
          )
        )}
      </div>

      {/* Advanced options stay folded: caps, rate and the paste-as-text box. */}
      <details className="esm-more">
        <summary>{t.optionsOpen}</summary>
        <div className="esm-more-grid">
          <label className="esm-field">
            <span className="esm-field-label">{t.maxHoursLabel}</span>
            <input
              id="esm-max-hours"
              name="esm-max-hours"
              className="esm-input"
              type="number"
              min={1}
              max={80}
              value={maxHours}
              onChange={(e) => setMaxHours(Math.max(1, Math.min(80, Number(e.target.value) || 1)))}
            />
          </label>
          <label className="esm-field">
            <span className="esm-field-label">{t.rateLabel}</span>
            <input
              id="esm-rate"
              name="esm-rate"
              className="esm-input"
              type="number"
              min={0}
              step="0.5"
              value={rate}
              onChange={(e) => setRate(Math.max(0, Number(e.target.value) || 0))}
            />
          </label>
        </div>
      {/* Quick shift-pattern tabs, directly under the tool card's top edge. */}
        <div className="esm-tabs" role="group" aria-label={t.patternLabel}>
        {PATTERNS.map((p) => (
          <button
            key={p.id}
            id={`esm-pattern-${p.id}`}
            name={`esm-pattern-${p.id}`}
            type="button"
            className={`esm-tab${pattern === p.id ? " esm-tab-active" : ""}`}
            aria-pressed={pattern === p.id}
            onClick={() => setPattern(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <p className="esm-hint">{t.patternHint}</p>

        <div className="esm-row-actions">
          <button
            type="button"
            id="esm-add-employee"
            name="esm-add-employee"
            className="esm-button-quiet esm-pointer"
            onClick={addRow}
            disabled={atLimit}
          >
            + {t.addEmployee}
          </button>
          <button type="button" className="esm-button-quiet esm-pointer" onClick={resetSample}>
            {t.resetToSample}
          </button>
          <button type="button" className="esm-button-quiet esm-pointer" onClick={clearAll}>
            {t.clearAll}
          </button>
        </div>
        {atLimit ? <p className="esm-note">{t.freeRowsNote}</p> : null}
        <label className="esm-field" htmlFor="esmstaff">
          <span className="esm-field-label">{t.staffLabel}</span>
          <textarea
            id="esmstaff"
            name="esmstaff"
            className="esm-textarea"
            data-tool-input="esmstaff"
            rows={5}
            value={paste}
            onChange={(e) => onPasteChange(e.target.value)}
          />
        </label>
        <p className="esm-hint">{t.toolHint}</p>
        {pasteIssues.length > 0 ? (
          <p className="esm-error">
            {formatMessage(t.errorLine, { line: "1", problem: pasteIssues[0] })}
          </p>
        ) : null}
      </details>
      {pasteIssues.length > 0 ? (
        <p className="esm-error" role="alert" data-tool-error>
          {t.errorBadDay}
        </p>
      ) : null}

      {/* Primary action: re-runs the solver from the current rows. */}
      <button
        type="button"
        id="esm-generate"
        name="esm-generate"
        className="esm-button-primary esm-generate"
        data-operation="generate-schedule"
        data-jtbd-action="generate-schedule"
        data-tool-action="generate"
        onClick={generate}
      >
        {activeRows.length === 0 ? t.generateNotReady : t.generateReady}
      </button>
      {error ? (
        <p className="esm-error" role="alert" data-tool-error>
          {error}
        </p>
      ) : null}
      <p className="esm-sr" role="status" aria-live="polite">
        {announce}
      </p>

      {/* The solved week, ready before any click. */}
      <div className="esm-result" data-tool-output="schedule-grid">
        <h2 className="esm-result-heading">{t.resultHeading}</h2>
        <div className="esm-scroll">
          <table className="esm-grid">
            <thead>
              <tr>
                <th scope="col" className="esm-grid-shift-col">
                  {t.patternLabel}
                </th>
                {DAY_SHORT.map((day) => (
                  <th scope="col" key={day}>
                    {day}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.shifts.map((shift, s) => (
                <tr key={shift.label}>
                  <th scope="row" className="esm-grid-shift">
                    {shift.label}
                    <span className="esm-grid-time">
                      {shift.start}–{shift.end}
                    </span>
                  </th>
                  {DAY_SHORT.map((_, day) => {
                    const a = result.assignments.find(
                      (as) => as.day === day && as.shiftIndex === s,
                    );
                    const filled = a && a.staffIndex !== null;
                    return (
                      <td
                        key={day}
                        className={`esm-cell esm-shift-${s % 3}${filled ? "" : " esm-cell-open"}`}
                      >
                        {filled ? result.staff[a!.staffIndex as number].name : t.unfilledCell}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Exports and the hours/overtime table appear once the visitor has
            run the solver, keeping the opening screen at the control budget. */}
        {hasRun ? (
        <div className="esm-exports">
          <button type="button" id="esm-free-pdf" className="esm-button-secondary esm-pointer" onClick={exportPdf}>
            {t.printExport}
          </button>
          <button type="button" className="esm-button-secondary esm-pointer" onClick={exportCsv}>
            {isPro ? t.csvExport : t.csvExportPro}
          </button>
          <button type="button" className="esm-button-secondary esm-pointer" onClick={exportIcs}>
            {isPro ? t.icsExport : t.icsExportPro}
          </button>
          <p className="esm-note esm-feedback">
            Schedule sorted? <a href="/contact/">Tell us how it went</a> — feedback shapes what we improve next.
          </p>
        </div>
        ) : null}

        {hasRun ? (
        <details className="esm-hours-fold">
          <summary>
            {t.hoursHeading} — {t.totalLabel}: {totalHours}h · ${totalCost.toFixed(2)} ·{" "}
            {t.colOvertime}: {totalOvertime}h
          </summary>
          <div className="esm-scroll">
            <table className="esm-hours">
            <thead>
              <tr>
                <th scope="col">{t.colName}</th>
                <th scope="col">{t.colRole}</th>
                <th scope="col">{t.colShifts}</th>
                <th scope="col">{t.colHours}</th>
                <th scope="col">{t.colOvertime}</th>
                <th scope="col">{t.colCost}</th>
              </tr>
            </thead>
            <tbody>
              {result.hours.map((p) => (
                <tr key={p.name}>
                  <th scope="row">{p.name}</th>
                  <td>{p.role}</td>
                  <td>{p.shifts}</td>
                  <td>{p.hours}h</td>
                  <td className={p.overtime > 0 ? "esm-overtime" : undefined}>{p.overtime}h</td>
                  <td>${p.cost.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={3}>
                  {t.totalLabel}
                </th>
                <td>{totalHours}h</td>
                <td>{totalOvertime}h</td>
                <td>${totalCost.toFixed(2)}</td>
              </tr>
            </tfoot>
          </table>
          </div>
        </details>
        ) : null}

        <p className="esm-checks">
          {formatMessage(t.checksLine, {
            conflicts: result.checks.conflicts,
            overtime: result.checks.overtimeHours,
            unfilled: result.checks.unfilled,
          })}
        </p>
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
