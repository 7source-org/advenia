// Constants the browser takes without the schemas, and so without Zod; `schemas.ts` re-exports them.

/** What a Report is served as: chosen by the `Accept` header of `/api/v1`, recorded in the audit log. */
export const REPORT_FORMATS = ["json", "csv", "xlsx", "pdf"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/** The formats a Report is sent in as a file (an attachment): every one but JSON. */
export type ReportFileFormat = Exclude<ReportFormat, "json">;

/** The media type of each Report format: what the `Accept` header asks for, and what the file is sent as. */
export const REPORT_MEDIA_TYPES: Record<ReportFormat, string> = {
    json: "application/json",
    csv: "text/csv",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pdf: "application/pdf",
};

/** The longest period a Report covers, in days, both ends included. */
export const MAX_REPORT_DAYS = 366;
