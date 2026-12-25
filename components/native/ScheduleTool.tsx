"use client";

import { useRef, useState } from "react";
import { DAY_NAMES, generateSchedule, sampleStaffText, type ScheduleOptions, type ScheduleResult } from "@/lib/schedule";
import { schedulePdf } from "@/lib/pdf";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

type Props = { strings: UiStrings };

const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type Issue = { line: number; message: string };

/** Names the offending lines instead of one generic message, so pasted prose or a typo is diagnosable. */
function describeIssues(issues: Issue[], t: UiStrings): string {
  const problem = (message: string) =>
    message.startsWith("use weekday") ? t.errorBadDay : t.errorMissingName;
  const shown = issues.slice(0, 3).map((i) =>
    i.line > 0 ? formatMessage(t.errorLine, { line: String(i.line), problem: problem(i.message) }) : t.errorNoStaff
  );
  const rest = issues.length - shown.length;
  return shown.join(" ") + (rest > 0 ? formatMessage(t.errorMore, { count: String(rest) }) : "");
}

export default function ScheduleTool({ strings: t }: Props) {
  const [text, setText] = useState(sampleStaffText());
  const [options, setOptions] = useState<ScheduleOptions>({ shiftsPerDay: 2, maxHoursPerWeek: 40, hourlyRate: 15 });
  const [result, setResult] = useState<ScheduleResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "working" | "success" | "error">("idle");
  const [touched, setTouched] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const ready = text.split(/\r?\n/).some((l) => l.trim());

  function run() {
    setTouched(true);
    if (!ready || phase === "working") return;
    setPhase("working");
    setError(null);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const outcome = generateSchedule(text, options);
      if (!outcome.ok) {
        setResult(null);
        setError(describeIssues(outcome.issues, t));
        setPhase("error");
        return;
      }
      setError(null);
      setResult(outcome.result);
      setPhase("success");
    }, 0);
  }

  function reset() {
    if (timer.current) clearTimeout(timer.current);
    setText(sampleStaffText());
    setResult(null);
    setError(null);
    setTouched(false);
    setPhase("idle");
  }

  function downloadPdf() {
    if (!result) return;
    try {
      const blob = schedulePdf(result, t.printWatermark);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "team-schedule.pdf";
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      setError(t.pdfError);
      setPhase("error");
    }
  }

  /** The Monday of the current week, so exports carry real dates. */
  function weekDates(): Date[] {
    const now = new Date();
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, d) => {
      const day = new Date(monday);
      day.setDate(monday.getDate() + d);
      return day;
    });
  }

  function downloadCsv() {
    if (!result) return;
    try {
      const dates = weekDates();
      const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
      const row = (cells: string[]) => cells.join(",");
      const rows: string[] = [
        row(["Day", "Date", "Shift", "Time", "Name", "Role"]),
        ...result.assignments.map((a) =>
          row([
            q(DAY_NAMES[a.day]),
            q(dates[a.day].toISOString().slice(0, 10)),
            q(result.shifts[a.shiftIndex].label),
            q(result.shifts[a.shiftIndex].time),
            q(a.staffIndex !== null ? result.staff[a.staffIndex].name : "Unfilled"),
            q(a.staffIndex !== null ? result.staff[a.staffIndex].role : ""),
          ])
        ),
        row(["", "", "", "", "", ""]),
        row(["Name", "Role", "Shifts", "Hours", "Cost", ""]),
        ...result.hours.map((p) =>
          row([q(p.name), q(p.role), String(p.shifts), String(p.hours), p.cost.toFixed(2), ""])
        ),
      ];
      const blob = new Blob([rows.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "team-schedule.csv";
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      setError(t.exportError);
      setPhase("error");
    }
  }

  function downloadIcs() {
    if (!result) return;
    try {
      const dates = weekDates();
      const pad = (n: number) => String(n).padStart(2, "0");
      const stamp = () => new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
      const lines: string[] = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Employee Schedule Maker//EN"];
      for (const a of result.assignments) {
        const shift = result.shifts[a.shiftIndex];
        const [start, end] = shift.time.split("–").map((s) => s.trim());
        if (!start || !end) continue;
        const d = dates[a.day];
        const dateKey = (hm: string) =>
          `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(Number(hm.split(":")[0]))}${pad(Number(hm.split(":")[1]))}00`;
        const person = a.staffIndex !== null ? result.staff[a.staffIndex] : null;
        lines.push(
          "BEGIN:VEVENT",
          `UID:esm-${stamp()}-${a.day}-${a.shiftIndex}@employeeschedulemaker.app`,
          `DTSTAMP:${stamp()}`,
          `DTSTART:${dateKey(start)}`,
          `DTEND:${dateKey(end)}`,
          `SUMMARY:${person ? `${person.name} — ${shift.label}` : `Unfilled — ${shift.label}`}`,
          `DESCRIPTION:${person ? person.role : "No one assigned"} (${shift.time})`,
          "END:VEVENT"
        );
      }
      lines.push("END:VCALENDAR");
      const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "team-schedule.ics";
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      setError(t.exportError);
      setPhase("error");
    }
  }

  const grid = result
    ? result.days.map((_, day) => result.assignments.filter((a) => a.day === day).sort((a, b) => a.shiftIndex - b.shiftIndex))
    : null;

  return (
    <div
      className="esm-tool"
      data-capability="schedule-generator"
      data-operation="generate-schedule"
      data-state={phase}
      data-task-reason={phase === "error" ? (error ? "invalid_input" : "solve_failed") : undefined}
    >
      <label className="esm-tool-label" htmlFor="esmstaff">
        {t.toolTitle}
      </label>
      <p id="esm-hint" className="esm-tool-hint">{t.toolHint}</p>
      <p className="esm-example-credit" data-shipsite-example-credit>{t.exampleCredit}</p>
      <textarea
        id="esmstaff"
        className="esm-textarea"
        data-tool-input="esmstaff"
        rows={6}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-describedby={error ? "esm-error esm-hint" : "esm-hint"}
      />
      <details className="esm-options">
        <summary>{t.optionsOpen}</summary>
        <div className="esm-options-grid">
          <label className="esm-field">
            <span>{t.shiftsPerDayLabel}</span>
            <span className="esm-select-wrap">
              <select
                value={options.shiftsPerDay}
                onChange={(e) => setOptions({ ...options, shiftsPerDay: Number(e.target.value) as 1 | 2 })}
              >
                <option value={1}>{t.shiftsPerDayOne}</option>
                <option value={2}>{t.shiftsPerDayTwo}</option>
              </select>
            </span>
          </label>
          <label className="esm-field">
            <span>{t.maxHoursLabel}</span>
            <input
              className="esm-input"
              type="number"
              min={1}
              max={80}
              value={options.maxHoursPerWeek}
              onChange={(e) => setOptions({ ...options, maxHoursPerWeek: Math.max(1, Number(e.target.value) || 40) })}
            />
          </label>
          <label className="esm-field">
            <span>{t.rateLabel}</span>
            <input
              className="esm-input"
              type="number"
              min={0}
              step={0.5}
              value={options.hourlyRate}
              onChange={(e) => setOptions({ ...options, hourlyRate: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
        </div>
      </details>
      <div className="esm-tool-actions">
        <span className="esm-primary-wrap">
          <button
            type="button"
            className="esm-btn esm-btn-primary"
            data-jtbd-action="generate-schedule"
            data-tool-action="generate"
            onClick={run}
            aria-disabled={!ready || phase === "working"}
            aria-busy={phase === "working"}
          >
            {phase === "working" ? t.generating : ready ? t.generateReady : t.generateNotReady}
          </button>
        </span>
        <button type="button" className="esm-btn-quiet" data-shipsite-example onClick={reset}>
          {t.exampleButton}
        </button>
      </div>

      {error && (
        <p id="esm-error" className="esm-error" role="alert">
          {error}
        </p>
      )}

      {result && grid && (
        <div className="esm-result" data-tool-output aria-live="polite" data-state="success">
          <p className="esm-checks" role="status">
            {formatMessage(t.checksLine, {
              conflicts: result.checks.conflicts,
              overtime: `${result.checks.overtimeHours}h`,
              unfilled: result.checks.unfilled,
            })}
          </p>
          <div className="esm-grid-wrap">
            <table className="esm-grid">
              <thead>
                <tr>
                  <th scope="col" className="esm-grid-shift" aria-label="Shift" />
                  {DAY_SHORT.map((d) => (
                    <th scope="col" key={d}>{d}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.shifts.map((shift, s) => (
                  <tr key={shift.label}>
                    <th scope="row" className="esm-grid-shift">
                      {shift.label}
                      <span className="esm-grid-time">{shift.time}</span>
                    </th>
                    {DAY_SHORT.map((d, day) => {
                      const a = grid[day][s];
                      const person = a && a.staffIndex !== null ? result.staff[a.staffIndex] : null;
                      return (
                        <td key={d} className={person ? "esm-shift-cell" : a ? "esm-unfilled" : "esm-off-cell"}>
                          {person ? person.name : a ? t.unfilledCell : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ss-scroll">
            <table className="esm-hours">
            <caption className="esm-hours-caption">{t.hoursHeading}</caption>
            <thead>
              <tr>
                <th scope="col">{t.colName}</th>
                <th scope="col">{t.colRole}</th>
                <th scope="col">{t.colShifts}</th>
                <th scope="col">{t.colHours}</th>
                <th scope="col">{t.colCost}</th>
              </tr>
            </thead>
            <tbody>
              {result.hours.map((p) => (
                <tr key={p.name}>
                  <th scope="row">{p.name}</th>
                  <td>{p.role}</td>
                  <td className="num">{p.shifts}</td>
                  <td className="num">{p.hours}h{p.overtime > 0 ? ` (+${p.overtime}h OT)` : ""}</td>
                  <td className="num">${p.cost.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
          <div className="esm-export-row">
            <button type="button" className="esm-btn-secondary" onClick={downloadPdf}>
              {t.printExport}
            </button>
            <button type="button" className="esm-btn-secondary" onClick={downloadCsv}>
              {t.csvExport}
            </button>
            <button type="button" className="esm-btn-secondary" onClick={downloadIcs}>
              {t.icsExport}
            </button>
            <span className="esm-export-note">{t.printNote}</span>
          </div>
          <p className="esm-print-watermark" aria-hidden="true">{t.printWatermark}</p>
        </div>
      )}
      <span id="esm-hint-fallback" hidden aria-hidden="true" />
    </div>
  );
}
