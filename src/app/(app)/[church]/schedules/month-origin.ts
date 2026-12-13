import type { ListSchedulesQuery } from "@/features/schedules/schemas";

/** The month and Ministry of the Schedules page the reader came from, kept on the way to a Service or a Schedule and back. */
export const monthOrigin = ({ month, ministryId }: Pick<ListSchedulesQuery, "month" | "ministryId">, fallbackMonth: string) =>
    new URLSearchParams({ month: month ?? fallbackMonth, ...(ministryId && { ministryId }) });
