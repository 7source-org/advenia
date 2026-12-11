import { ApiError } from "@/lib/api/errors";
import type { ReportFormat } from "./schemas";

/** The media type of each Report format. */
export const REPORT_MEDIA_TYPES: Record<ReportFormat, string> = {
    json: "application/json",
    csv: "text/csv",
};

/**
 * What a media range of the `Accept` header asks for: a format, the formats of a type (`text/*`), or (`*\/*`) every
 * format, in the order the resource serves them.
 */
function formatsOf(range: string, served: readonly ReportFormat[]): readonly ReportFormat[] {
    if (range === "*/*") return served;
    if (range.endsWith("/*")) return served.filter((format) => REPORT_MEDIA_TYPES[format].startsWith(range.slice(0, -1)));
    return served.filter((format) => REPORT_MEDIA_TYPES[format] === range);
}

/**
 * The format a Report is served in, from the request's `Accept` header: the first one the resource serves in the
 * header's quality order (JSON for a missing header or `*\/*`); `406 REPORT_FORMAT_NOT_ACCEPTABLE` when none.
 */
export function reportFormatOf(accept: string | null, served: readonly ReportFormat[]): ReportFormat {
    const ranges = (accept?.trim() ? accept : "*/*")
        .split(",")
        .map((entry, index) => {
            const [range = "", ...parameters] = entry.split(";").map((part) => part.trim().toLowerCase());
            const quality = parameters.find((parameter) => parameter.startsWith("q="));
            return { range, quality: quality ? Number(quality.slice(2)) : 1, index };
        })
        .filter(({ quality }) => quality > 0)
        .sort((a, b) => b.quality - a.quality || a.index - b.index);
    for (const { range } of ranges) {
        const [format] = formatsOf(range, served);
        if (format) return format;
    }
    throw new ApiError(
        406,
        "REPORT_FORMAT_NOT_ACCEPTABLE",
        `This resource is served as ${served.map((format) => REPORT_MEDIA_TYPES[format]).join(", ")}`,
    );
}
