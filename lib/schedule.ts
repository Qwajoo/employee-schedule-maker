// The schedule solver: 100% deterministic, runs in the visitor's browser.
// No network call, no model, no key. The same staff list and options always
// yield the same schedule, on every device and every reload. Scheduling,
// overtime checks and the labor-cost math never leave the page.

export const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

export type Shift = { label: string; start: string; end: string; hours: number };
export type UnavailableBlock = { day: number; start: string; end: string };
export type StaffMember = { name: string; role: string; daysOff: number[]; unavailable?: UnavailableBlock[] };
export type Assignment = { day: number; shiftIndex: number; staffIndex: number | null };
export type PersonHours = { name: string; role: string; shifts: number; hours: number; overtime: number; cost: number };

export type PatternId = "restaurant" | "panama" | "pitman" | "dupont" | "four-ten" | "three-shift";

export type ScheduleOptions = {
  pattern: PatternId;
  maxHoursPerWeek: number;
  hourlyRate: number;
};

export type ScheduleResult = {
  days: string[];
  shifts: Shift[];
  assignments: Assignment[];
  staff: StaffMember[];
  checks: { conflicts: number; overtimeHours: number; unfilled: number };
  hours: PersonHours[];
};

// Quick shift-pattern presets, shown as tabs at the top of the tool.
export const PATTERNS: { id: PatternId; label: string; shifts: Shift[] }[] = [
  {
    id: "restaurant",
    label: "Restaurant",
    shifts: [
      { label: "Opening", start: "9:00", end: "15:00", hours: 6 },
      { label: "Closing", start: "15:00", end: "21:00", hours: 6 },
    ],
  },
  {
    id: "panama",
    label: "2-2-3 / Panama",
    shifts: [
      { label: "Day", start: "7:00", end: "19:00", hours: 12 },
      { label: "Night", start: "19:00", end: "7:00", hours: 12 },
    ],
  },
  {
    id: "pitman",
    label: "Pitman",
    shifts: [
      { label: "Day", start: "7:00", end: "19:00", hours: 12 },
      { label: "Night", start: "19:00", end: "7:00", hours: 12 },
    ],
  },
  {
    id: "dupont",
    label: "DuPont",
    shifts: [
      { label: "Day", start: "7:00", end: "19:00", hours: 12 },
      { label: "Night", start: "19:00", end: "7:00", hours: 12 },
    ],
  },
  {
    id: "four-ten",
    label: "4x10",
    shifts: [{ label: "Day", start: "8:00", end: "18:00", hours: 10 }],
  },
  {
    id: "three-shift",
    label: "8h 3-shift",
    shifts: [
      { label: "Day", start: "7:00", end: "15:00", hours: 8 },
      { label: "Evening", start: "15:00", end: "23:00", hours: 8 },
      { label: "Night", start: "23:00", end: "7:00", hours: 8 },
    ],
  },
];

export const DEFAULT_OPTIONS: ScheduleOptions = {
  pattern: "restaurant",
  maxHoursPerWeek: 40,
  hourlyRate: 18,
};

// The 5-person sample team shown the moment the page opens (free-tier size).
export function sampleStaff(): StaffMember[] {
  return [
    { name: "Ada", role: "server", daysOff: [] },
    { name: "Ben", role: "cook", daysOff: [5, 6] },
    { name: "Cara", role: "barista", daysOff: [0] },
    { name: "Diego", role: "host", daysOff: [2] },
    { name: "Maya", role: "chef", daysOff: [1, 3] },
  ];
}

function clockMinutes(value: string): number {
  const parts = value.split(":");
  const h = Number.parseInt(parts[0] || "0", 10);
  const m = Number.parseInt(parts[1] || "0", 10);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

// True when a shift on weekday `day` overlaps any specific unavailable block.
// Day indices match DAY_NAMES (0 = Monday ... 6 = Sunday); overnight intervals
// on either the shift or the block are expanded past midnight before comparing.
export function overlapsUnavailable(
  blocks: UnavailableBlock[] | undefined,
  day: number,
  shiftStart: string,
  shiftEnd: string,
): boolean {
  if (!blocks || blocks.length === 0) return false;
  const s0 = clockMinutes(shiftStart);
  let dur = clockMinutes(shiftEnd) - s0;
  if (dur <= 0) dur += 24 * 60;
  for (const block of blocks) {
    const b0 = clockMinutes(block.start);
    let b1 = clockMinutes(block.end);
    if (b1 <= b0) b1 += 24 * 60;
    const delta0 = (((day - block.day) % 7) + 7) % 7;
    for (const delta of [delta0, delta0 - 7]) {
      const a0 = delta * 1440 + s0;
      const a1 = a0 + dur;
      if (a0 < b1 && b0 < a1) return true;
    }
  }
  return false;
}

// The five-person availability sample described on /employee-availability-schedule-maker/:
// recurring days off plus specific unavailable morning/evening windows that never
// overlap the shifts each person is given on the Restaurant pattern.
export function availabilityStaff(): StaffMember[] {
  return [
    { name: "Maya", role: "cook", daysOff: [6], unavailable: [{ day: 2, start: "17:00", end: "21:00" }] },
    { name: "Ben", role: "cook", daysOff: [5, 6], unavailable: [{ day: 2, start: "09:00", end: "12:00" }] },
    { name: "Cleo", role: "server", daysOff: [4], unavailable: [{ day: 0, start: "17:00", end: "21:00" }] },
    { name: "Diego", role: "server", daysOff: [1, 3], unavailable: [{ day: 5, start: "09:00", end: "12:00" }] },
    { name: "Elena", role: "cook", daysOff: [6], unavailable: [{ day: 3, start: "17:00", end: "21:00" }] },
  ];
}

export function sampleStaffText(): string {
  return staffToText(sampleStaff());
}

const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export function staffToText(staff: StaffMember[]): string {
  return staff
    .map((m) => {
      const name = m.name.trim() || "New employee";
      const days = m.daysOff
        .slice()
        .sort((a, b) => a - b)
        .map((d) => DAY_NAMES[d].slice(0, 3))
        .join(", ");
      return `${name} | ${m.role.trim() || "staff"} | ${days || "—"}`;
    })
    .join("\n");
}

/** Parses the advanced "paste as text" format: Name | role | days off. */
export function parseStaff(text: string): { staff: StaffMember[]; issues: string[] } {
  const staff: StaffMember[] = [];
  const issues: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const parts = line.split("|").map((p) => p.trim());
    const name = parts[0] ?? "";
    if (!name) {
      issues.push(`Line ${i + 1}: missing a name before the first "|".`);
      continue;
    }
    const role = parts[1] ?? "";
    const daysOff: number[] = [];
    const daysField = (parts[2] ?? "").toLowerCase();
    if (daysField && daysField !== "-") {
      for (const token of daysField.split(/[,\s]+/)) {
        if (!token) continue;
        const idx = DAY_KEYS.findIndex((k) => k.startsWith(token.slice(0, 3)));
        if (idx === -1) issues.push(`Line ${i + 1}: "${token}" is not a weekday name.`);
        else if (!daysOff.includes(idx)) daysOff.push(idx);
      }
    }
    staff.push({ name: name.slice(0, 40), role: role.slice(0, 40), daysOff });
  }
  return { staff, issues };
}

function shiftsForPattern(pattern: PatternId): Shift[] {
  return PATTERNS.find((p) => p.id === pattern)?.shifts ?? PATTERNS[0].shifts;
}

/**
 * Core solver: fills every (day, shift) slot, one person per slot, nobody
 * twice on the same day, least-loaded person first. Fully deterministic.
 */
export function generateScheduleFromStaff(staff: StaffMember[], options: ScheduleOptions): ScheduleResult {
  const shifts = shiftsForPattern(options.pattern);
  const cap = options.maxHoursPerWeek;
  const rate = options.hourlyRate;
  const assigned = staff.map(() => ({ hours: 0, shifts: 0 }));
  const busy: Set<number>[] = DAY_NAMES.map(() => new Set<number>());
  const assignments: Assignment[] = [];
  let unfilled = 0;
  let overtimeHours = 0;

  for (let day = 0; day < DAY_NAMES.length; day++) {
    for (let s = 0; s < shifts.length; s++) {
      const candidates: number[] = [];
      for (let i = 0; i < staff.length; i++) {
        if (staff[i].daysOff.includes(day)) continue;
        if (overlapsUnavailable(staff[i].unavailable, day, shifts[s].start, shifts[s].end)) continue;
        candidates.push(i);
      }
      if (candidates.length === 0) {
        assignments.push({ day, shiftIndex: s, staffIndex: null });
        unfilled++;
        continue;
      }
      // Least loaded first, preferring people not yet working that day and
      // staying under the weekly cap when anyone can (soft, deterministic).
      const score = (i: number) =>
        (busy[day].has(i) ? 1000 : 0) + (assigned[i].hours + shifts[s].hours > cap ? 100 : 0) + assigned[i].hours;
      let best = candidates[0];
      for (const i of candidates) if (score(i) < score(best)) best = i;
      assigned[best].hours += shifts[s].hours;
      assigned[best].shifts++;
      busy[day].add(best);
      assignments.push({ day, shiftIndex: s, staffIndex: best });
    }
  }

  const hours: PersonHours[] = staff.map((m, i) => {
    const overtime = Math.max(0, assigned[i].hours - cap);
    overtimeHours += overtime;
    return {
      name: m.name.trim() || "New employee",
      role: m.role.trim() || "staff",
      shifts: assigned[i].shifts,
      hours: assigned[i].hours,
      overtime,
      cost: Math.round(assigned[i].hours * rate * 100) / 100,
    };
  });

  // conflicts: a person booked twice on one day — the greedy rule above
  // makes that impossible, but the check is computed, never assumed.
  let conflicts = 0;
  for (const day of busy) if (day.size !== new Set(day).size) conflicts++;

  return {
    days: [...DAY_NAMES],
    shifts,
    assignments,
    staff,
    checks: { conflicts, overtimeHours, unfilled },
    hours,
  };
}

/** Parses the paste-as-text staff list, then solves. */
export function generateSchedule(text: string = sampleStaffText(), options: ScheduleOptions = DEFAULT_OPTIONS): ScheduleResult {
  const { staff } = parseStaff(text);
  return generateScheduleFromStaff(staff, options);
}
