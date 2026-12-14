export function newDutyOptions() {
  return {
    holidayRest: false,
    calendarSource: "TW" as const,
    holidays: [] as string[],
    flexMinutes: 0,
    deductions: {
      late: null,
      early: null,
      absent: null,
      missed: null,
    } as Record<"late" | "early" | "absent" | "missed", number | null>,
    correction: {
      enabled: false,
      types: ["in", "out"] as ("in" | "out")[],
      withinDays: 7,
      monthlyLimit: 3,
      cutoffDay: 5,
    },
  };
}
