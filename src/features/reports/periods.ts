import { Temporal } from "@js-temporal/polyfill";

export const REPORT_PRESETS = ["thisMonth", "nextMonth", "thisQuarter", "thisYear"] as const;
export type ReportPreset = (typeof REPORT_PRESETS)[number];

const month = (date: Temporal.PlainDate) => ({ from: date.with({ day: 1 }), to: date.with({ day: date.daysInMonth }) });

/** The periods offered on the Reports page, each with the local dates it covers, from today in the Church's time zone. */
export function reportPresets(today: string): { key: ReportPreset; from: string; to: string }[] {
    const date = Temporal.PlainDate.from(today);
    const quarterStart = date.with({ month: Math.floor((date.month - 1) / 3) * 3 + 1, day: 1 });
    const periods: Record<ReportPreset, { from: Temporal.PlainDate; to: Temporal.PlainDate }> = {
        thisMonth: month(date),
        nextMonth: month(date.with({ day: 1 }).add({ months: 1 })),
        thisQuarter: { from: quarterStart, to: quarterStart.add({ months: 3 }).subtract({ days: 1 }) },
        thisYear: { from: date.with({ month: 1, day: 1 }), to: date.with({ month: 12, day: 31 }) },
    };
    return REPORT_PRESETS.map((key) => ({ key, from: periods[key].from.toString(), to: periods[key].to.toString() }));
}
