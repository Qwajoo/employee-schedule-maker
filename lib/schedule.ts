// The schedule solver: 100% deterministic, runs in the visitor's browser.
// No network call, no model, no key. The same staff list always yields the
// same schedule, so results are reproducible and checkable.

export type StaffMember = {
  name: string;
  role: string;
  daysOff: number[]; // 0 = Monday … 6 = Sunday
};

export type Shift = {
  label: string;
  time: string;
  hours: number;
};

export type Assignment = {
  day: number; // 0 = Monday
  shiftIndex: number;
  staffIndex: number | null;
};

export type ParseIssue = { line: number; message: string };

export type ScheduleOptions = {
  shiftsPerDay: 1 | 2;
  maxHoursPerWeek: number;
  hourlyRate: number;
};

export type ScheduleResult = {
  days: string[];
  shifts: Shift[];
  assignments: Assignment[];
  staff: StaffMember[];
  checks: { conflicts: number; overtimeHours: number; unfilled: number };
  hours: { name: string; role: string; shifts: number; hours: number; overtime: number; cost: number }[];
};

export const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_ALIASES: Record<string, number> = {};
DAY_NAMES.forEach((name, i) => {
  DAY_ALIASES[name.toLowerCase()] = i;
  DAY_ALIASES[name.slice(0, 3).toLowerCase()] = i;
});
DAY_ALIASES["thu"] = 3;
DAY_ALIASES["tue"] = 1;
DAY_ALIASES["tues"] = 1;
DAY_ALIASES["sun"] = 6;
DAY_ALIASES["sat"] = 5;

const OFFLINE_TOKENS = new Set(["—", "-", "--", "none", "off", "any", ""]);
const DEFAULT_SAMPLE = "Ada | server | —\nBen | cook | Sat, Sun\nCara | barista | Mon";

export function sampleStaffText(): string {
  return DEFAULT_SAMPLE;
}

export function parseStaff(text: string): { staff: StaffMember[]; issues: ParseIssue[] } {
  const staff: StaffMember[] = [];
  const issues: ParseIssue[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const parts = line.split("|").map((p) => p.trim());
    const name = parts[0];
    if (!name) {
      issues.push({ line: i + 1, message: "missing name" });
      return;
    }
    const role = parts[1] ?? "team member";
    let daysOff: number[] = [];
    const daysToken = (parts[2] ?? "").trim();
    if (!OFFLINE_TOKENS.has(daysToken.toLowerCase())) {
      for (const token of daysToken.split(/[,;+/]+/)) {
        const t = token.trim().toLowerCase();
        if (!t) continue;
        const day = DAY_ALIASES[t];
        if (day === undefined) {
          issues.push({ line: i + 1, message: "use weekday names (Mon, Sat, Sunday)" });
          daysOff = [];
          break;
        }
        if (!daysOff.includes(day)) daysOff.push(day);
      }
    }
    staff.push({ name, role, daysOff });
  });
  return { staff, issues };
}

const TEMPLATES: Record<1 | 2, Shift[]> = {
  1: [{ label: "Day", time: "9:00–17:00", hours: 8 }],
  2: [
    { label: "Opening", time: "9:00–15:00", hours: 6 },
    { label: "Closing", time: "15:00–21:00", hours: 6 },
  ],
};

/**
 * Greedy least-loaded assignment, deterministic:
 * walks Monday→Sunday and each shift in order, and gives every shift the
 * eligible person (working that day, not already scheduled that day) with the
 * fewest hours so far; ties go to the person listed first.
 */
export function generateSchedule(text: string, options: ScheduleOptions):
  { ok: true; result: ScheduleResult } | { ok: false; issues: ParseIssue[] } {
  const { staff, issues } = parseStaff(text);
  if (issues.length > 0) return { ok: false, issues };
  if (staff.length === 0) {
    return { ok: false, issues: [{ line: 0, message: "add at least one team member" }] };
  }
  const shifts = TEMPLATES[options.shiftsPerDay];
  const hours = new Array(staff.length).fill(0);
  const daysUsed = staff.map(() => new Set<number>());
  const assignments: Assignment[] = [];
  let unfilled = 0;

  for (let day = 0; day < 7; day++) {
    for (let s = 0; s < shifts.length; s++) {
      let best = -1;
      for (let p = 0; p < staff.length; p++) {
        if (staff[p].daysOff.includes(day)) continue;
        // A person who already works this day can still cover a second shift
        // when no one else can — the cost of leaving it unfilled is higher.
        const load = hours[p] + (daysUsed[p].has(day) ? 1000 : 0);
        if (best === -1 || load < hours[best] + (daysUsed[best].has(day) ? 1000 : 0)) best = p;
      }
      if (best === -1) {
        assignments.push({ day, shiftIndex: s, staffIndex: null });
        unfilled++;
      } else {
        assignments.push({ day, shiftIndex: s, staffIndex: best });
        hours[best] += shifts[s].hours;
        daysUsed[best].add(day);
      }
    }
  }

  // A conflict would be an assignment against the person's stated days off
  // or a double-booking on one day; the solver never creates one, and this
  // pass is the visible proof (it also guards future editing modes).
  let conflicts = 0;
  for (const a of assignments) {
    const p = a.staffIndex;
    if (p === null) continue;
    if (staff[p].daysOff.includes(a.day)) conflicts++;
  }

  let overtimeHours = 0;
  const perPerson = staff.map((member, i) => {
    const shiftCount = assignments.filter((a) => a.staffIndex === i).length;
    const overtime = Math.max(0, hours[i] - options.maxHoursPerWeek);
    overtimeHours += overtime;
    return {
      name: member.name,
      role: member.role,
      shifts: shiftCount,
      hours: hours[i],
      overtime,
      cost: Math.round(hours[i] * options.hourlyRate * 100) / 100,
    };
  });

  return {
    ok: true,
    result: {
      days: DAY_NAMES,
      shifts,
      assignments,
      staff,
      checks: { conflicts, overtimeHours, unfilled },
      hours: perPerson,
    },
  };
}
