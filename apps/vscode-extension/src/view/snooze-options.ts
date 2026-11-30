type SnoozeOption = { label: string; until: number };

const HOUR_MS = 3_600_000;

/** Snooze choices relative to `now`, in local time. */
const snoozeOptions = (now: number): SnoozeOption[] => {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  const nextWeek = new Date(tomorrow);
  nextWeek.setDate(nextWeek.getDate() + 6);
  return [
    { label: "1 hour", until: now + HOUR_MS },
    { label: "4 hours", until: now + 4 * HOUR_MS },
    { label: "Tomorrow, 09:00", until: tomorrow.getTime() },
    { label: "Next week, 09:00", until: nextWeek.getTime() },
  ];
};

export { snoozeOptions };
