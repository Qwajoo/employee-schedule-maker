"use client";

import { useMemo, useState } from "react";
import { generateSchedule, sampleStaffText, type ScheduleOptions, type ScheduleResult } from "@/lib/schedule";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

type Props = { strings: UiStrings };

const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function ScheduleTool({ strings: t }: Props) {
  const [text, setText] = useState(sampleStaffText());
  const [options, setOptions] = useState<ScheduleOptions>({ shiftsPerDay: 2, maxHoursPerWeek: 40, hourlyRate: 15 });
  const [result, setResult] = useState<ScheduleResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const ready = useMemo(() => text.split(/\r?\n/).some((l) => l.trim()), [text]);

  function run() {
    setTouched(true);
    if (!ready) return;
    const outcome = generateSchedule(text, options);
    if (!outcome.ok) {
      setResult(null);
      setError(outcome.issues.some((i) => i.message.startsWith("use weekday")) ? t.errorBadDay : t.errorNoStaff);
      return;
    }
    setError(null);
    setResult(outcome.result);
  }

  const grid = result
    ? result.days.map((_, day) => result.assignments.filter((a) => a.day === day).sort((a, b) => a.shiftIndex - b.shiftIndex))
    : null;

  return (
    <div
      className="esm-tool"
      data-capability="schedule-generator"
      data-operation="generate-schedule"
      data-state={error ? "error" : result ? "done" : "idle"}
    >
      <label className="esm-tool-label" htmlFor="esmstaff">
        {t.toolTitle}
      </label>
      <p className="esm-tool-hint">{t.toolHint}</p>
      <textarea
        id="esmstaff"
        className="esm-staff-input"
        data-tool-input="esmstaff"
        rows={6}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-describedby={error ? "esm-error" : "esm-hint"}
      />
      <div className="esm-tool-row">
        <details className="esm-options">
          <summary>{t.optionsOpen}</summary>
          <div className="esm-options-fields">
            <label>
              <span>{t.shiftsPerDayLabel}</span>
              <select
                value={options.shiftsPerDay}
                onChange={(e) => setOptions({ ...options, shiftsPerDay: Number(e.target.value) as 1 | 2 })}
              >
                <option value={1}>{t.shiftsPerDayOne}</option>
                <option value={2}>{t.shiftsPerDayTwo}</option>
              </select>
            </label>
            <label>
              <span>{t.maxHoursLabel}</span>
              <input
                type="number"
                min={1}
                max={80}
                value={options.maxHoursPerWeek}
                onChange={(e) => setOptions({ ...options, maxHoursPerWeek: Math.max(1, Number(e.target.value) || 40) })}
              />
            </label>
            <label>
              <span>{t.rateLabel}</span>
              <input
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
          <button
            type="button"
            className="esm-primary"
            onClick={run}
            aria-disabled={!ready}
            aria-busy={false}
            onClickCapture={undefined}
          >
            {ready ? t.generateReady : t.generateNotReady}
          </button>
          <button type="button" className="esm-quiet-link" onClick={() => { setText(sampleStaffText()); setResult(null); setError(null); }}>
            {t.resetToSample}
          </button>
        </div>
      </div>

      {error && (
        <p id="esm-error" className="esm-error" role="alert">
          {error}
        </p>
      )}

      {result && grid && (
        <div className="esm-result" data-tool-output aria-live="polite">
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
                        <td key={d} className={person ? "esm-cell filled" : "esm-cell"}>
                          {person ? person.name : t.unfilledCell}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
                  <td>{p.shifts}</td>
                  <td>{p.hours}h{p.overtime > 0 ? ` (+${p.overtime}h OT)` : ""}</td>
                  <td>${p.cost.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!touched && !result && <span id="esm-hint" className="esm-visually-hidden">{t.toolHint}</span>}
    </div>
  );
}
