import { MAX_REPORT_DAYS } from "@/features/reports/constants";

/** Why no usage report covers a period of valid dates, as its error code. Without Zod: the report's page needs it in the browser. */
export function usagePeriodProblem({ from, to }: { from: string; to: string }) {
    const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
    if (days < 1) return "REPORT_PERIOD_INVALID" as const;
    return days > MAX_REPORT_DAYS ? ("REPORT_PERIOD_TOO_LONG" as const) : null;
}
