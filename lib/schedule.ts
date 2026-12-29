export type Shift = { label: string; start: string; end: string; hours: number };
export type Assignment = { day: number; shiftIndex: number; staffIndex: number | null };
export type StaffMember = { name: string; role: string; daysOff: number[]; maxHours?: number; rate?: number };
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

const DAY_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function weekdayIndex(word: string): number {
  const w = word.trim().toLowerCase();
  if (!w) return -1;
  return DAY_FULL.findIndex((f, i) => w === f.toLowerCase() || w === DAY_SHORT[i].toLowerCase() || (w.length >= 3 && f.toLowerCase().startsWith(w)));
}

export function shiftHours(start: string, end: string): number {
  const toMin = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + (m || 0);
  };
  let diff = toMin(end) - toMin(start);
  if (diff <= 0) diff += 24 * 60;
  return Math.round((diff / 60) * 10) / 10;
}

export const PATTERNS: { id: PatternId; label: string; shifts: Shift[] }[] = [
  { id: "restaurant", label: "Restaurant", shifts: [{ label: "Opening", start: "9:00", end: "15:00", hours: 6 }, { label: "Closing", start: "15:00", end: "21:00", hours: 6 }] },
  { id: "panama", label: "2-2-3 / Panama", shifts: [{ label: "Day", start: "7:00", end: "13:00", hours: 6 }, { label: "Late", start: "13:00", end: "19:00", hours: 6 }] },
  { id: "pitman", label: "Pitman 2-2-2", shifts: [{ label: "Early", start: "6:00", end: "12:00", hours: 6 }, { label: "Late", start: "12:00", end: "18:00", hours: 6 }] },
  { id: "dupont", label: "DuPont", shifts: [{ label: "Day", start: "8:00", end: "14:00", hours: 6 }, { label: "Evening", start: "14:00", end: "20:00", hours: 6 }] },
  { id: "four-ten", label: "4 on 10 off", shifts: [{ label: "Block A", start: "8:00", end: "14:00", hours: 6 }, { label: "Block B", start: "14:00", end: "20:00", hours: 6 }] },
  { id: "three-shift", label: "3-shift rotation", shifts: [{ label: "First", start: "6:00", end: "12:00", hours: 6 }, { label: "Second", start: "14:00", end: "20:00", hours: 6 }] },
];

export const DEFAULT_OPTIONS: ScheduleOptions = { pattern: "restaurant", maxHoursPerWeek: 20, hourlyRate: 18 };

export function sampleStaff(): StaffMember[] {
  return [
    { name: "Ada", role: "Server", daysOff: [], maxHours: 20, rate: 18 },
    { name: "Ben", role: "Server", daysOff: [], maxHours: 20, rate: 18 },
    { name: "Cara", role: "Cook", daysOff: [], maxHours: 20, rate: 18 },
    { name: "Diego", role: "Cook", daysOff: [], maxHours: 20, rate: 18 },
    { name: "Maya", role: "Lead", daysOff: [], maxHours: 20, rate: 18 },
  ];
}

export function staffToText(staff: StaffMember[]): string {
  return staff.map((s) => {
    const base = [s.name, s.role || "Staff", String(s.maxHours ?? 20), String(s.rate ?? 18)];
    const off = s.daysOff.map((d) => DAY_SHORT[d]).join(" ");
    return off ? [...base, off].join(", ") : base.join(", ");
  }).join("\n");
}

function parseDaysOff(part: string): { days: number[]; bad: string[] } {
  const cleaned = part.replace(/[\u2010-\u2015\u2212]/g, "-").trim();
  if (!cleaned || cleaned === "-" || /^none$|^any$/i.test(cleaned)) return { days: [], bad: [] };
  const tokens = cleaned.split(/[,;|\s]+/).map((t) => t.trim()).filter(Boolean);
  const days: number[] = [];
  const bad: string[] = [];
  for (const tok of tokens) {
    const idx = weekdayIndex(tok);
    if (idx >= 0) { if (!days.includes(idx)) days.push(idx); } else bad.push(tok);
  }
  return { days: days.sort((a, b) => a - b), bad };
}

export function parseStaff(text: string, defaultRate = DEFAULT_OPTIONS.hourlyRate): { staff: StaffMember[]; issues: string[] } {
  const staff: StaffMember[] = [];
  const issues: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const sep = line.includes("|") ? "|" : line.includes("\t") ? "\t" : ",";
    const f = line.split(sep).map((s) => s.trim());
    const name = (f[0] || "").trim();
    if (!name || /^(name|employee|staff)$/i.test(name)) return;
    if (staff.length >= 50) return;
    let role = (f[1] || "Staff").trim() || "Staff";
    let maxHours = DEFAULT_OPTIONS.maxHoursPerWeek;
    let rate = defaultRate;
    let dayTokens = f.slice(2).join(", ");
    if (f.length >= 4) {
      const mh = Number(f[2]);
      const rt = Number(f[3]);
      if (f[2] !== "" && Number.isFinite(mh) && mh > 0) {
        maxHours = mh;
        if (Number.isFinite(rt) && rt >= 0) rate = rt;
        dayTokens = f.slice(4).join(", ");
      }
    } else if (f.length === 3 && f[2] !== "" && Number.isFinite(Number(f[2]))) {
      maxHours = Number(f[2]);
      dayTokens = "";
    }
    if (sep === "|" && f.length >= 5 && Number.isFinite(Number(f[3]))) {
      maxHours = Number(f[3]) || maxHours;
      rate = Number(f[4]) >= 0 ? Number(f[4]) : rate;
      dayTokens = f[2] || "";
    } else if (sep === "|" && f.length === 4 && Number.isFinite(Number(f[3])) && f[2] !== "") {
      const offTry = parseDaysOff(f[2]);
      if (offTry.bad.length === 0) { rate = Number(f[3]); dayTokens = f[2]; }
    }
    const { days, bad } = parseDaysOff(dayTokens);
    if (bad.length > 0) {
      issues.push(`Line ${i + 1}: "${bad[0]}" is not a weekday name I know (use Mon, Tue or Tuesday).`);
      return;
    }
    staff.push({ name, role, daysOff: days, maxHours, rate });
  });
  return { staff, issues };
}

function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
  let s1 = toMin(aStart), e1 = toMin(aEnd); if (e1 <= s1) e1 += 1440;
  let s2 = toMin(bStart), e2 = toMin(bEnd); if (e2 <= s2) e2 += 1440;
  return s1 < e2 && s2 < e1;
}

export function generateScheduleFromStaff(staffInput: StaffMember[], options: Partial<ScheduleOptions> = {}): ScheduleResult {
  const opts: ScheduleOptions = { ...DEFAULT_OPTIONS, ...options };
  const pattern = PATTERNS.find((p) => p.id === opts.pattern) || PATTERNS[0];
  const staff = staffInput.filter((s) => s.name.trim().length > 0);
  const slots: { day: number; shiftIndex: number }[] = [];
  for (let day = 0; day < 7; day++) {
    pattern.shifts.forEach((_, shiftIndex) => slots.push({ day, shiftIndex }));
  }
  function assignmentsPush(day: number, shiftIndex: number, staffIndex: number | null) { assignments.push({ day, shiftIndex, staffIndex }); }
  const byPerson: { day: number; shiftIndex: number }[][] = staff.map(() => []);
  const maxShifts = staff.map((s) => {
    const cap = s.maxHours ?? opts.maxHoursPerWeek;
    return Math.floor(cap / (pattern.shifts[0]?.hours || 6));
  });
  const assignments: Assignment[] = [];
  let unfilled = 0;
  for (const slot of slots) {
    const sh = pattern.shifts[slot.shiftIndex];
    let best = -1;
    let bestKey: [number, number, number] | null = null;
    for (let i = 0; i < staff.length; i++) {
      if (staff[i].daysOff.includes(slot.day)) continue;
      if (byPerson[i].length >= maxShifts[i]) continue;
      const clash = byPerson[i].some((a) => a.day === slot.day && overlaps(sh.start, sh.end, pattern.shifts[a.shiftIndex].start, pattern.shifts[a.shiftIndex].end));
      if (clash) continue;
      const key: [number, number, number] = [byPerson[i].length, byPerson[i].filter((a) => a.day === slot.day).length, i];
      if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
        best = i; bestKey = key;
      }
    }
    if (best >= 0) {
      byPerson[best].push({ day: slot.day, shiftIndex: slot.shiftIndex });
      assignmentsPush(slot.day, slot.shiftIndex, best);
    } else {
      unfilled += 1;
      assignmentsPush(slot.day, slot.shiftIndex, null);
    }
  }
  const hours: PersonHours[] = staff.map((s, i) => {
    const h = Math.round(byPerson[i].reduce((sum, a) => sum + (pattern.shifts[a.shiftIndex]?.hours || 0), 0) * 10) / 10;
    const cap = s.maxHours ?? opts.maxHoursPerWeek;
    const overtime = Math.max(0, Math.round((h - cap) * 10) / 10);
    const r = s.rate ?? opts.hourlyRate;
    return { name: s.name, role: s.role, shifts: byPerson[i].length, hours: h, overtime, cost: Math.round(h * r * 100) / 100 };
  });
  let conflicts = 0;
  for (let day = 0; day < 7; day++) {
    for (let i = 0; i < staff.length; i++) {
      const list = byPerson[i].filter((a) => a.day === day);
      for (let a = 0; a < list.length; a++) {
        for (let b = a + 1; b < list.length; b++) {
          const s1 = pattern.shifts[list[a].shiftIndex], s2 = pattern.shifts[list[b].shiftIndex];
          if (overlaps(s1.start, s1.end, s2.start, s2.end)) conflicts++;
        }
      }
    }
  }
  return {
    days: DAY_FULL,
    shifts: pattern.shifts,
    assignments,
    staff,
    checks: { conflicts, overtimeHours: Math.round(hours.reduce((s, p) => s + p.overtime, 0) * 10) / 10, unfilled },
    hours,
  };
}

export function generateSchedule(input: string | StaffMember[], options: Partial<ScheduleOptions> = {}): ScheduleResult {
  const staff = typeof input === "string" ? parseStaff(input, options.hourlyRate ?? DEFAULT_OPTIONS.hourlyRate).staff : input;
  return generateScheduleFromStaff(staff, options);
}
