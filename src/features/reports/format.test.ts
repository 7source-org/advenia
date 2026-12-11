import { describe, expect, it } from "vitest";
import { reportFormatOf } from "./format";

describe("reportFormatOf", () => {
    it("serves JSON for application/json, a missing header and */*", () => {
        expect(reportFormatOf("application/json", ["json", "csv"])).toBe("json");
        expect(reportFormatOf(null, ["json", "csv"])).toBe("json");
        expect(reportFormatOf("", ["json", "csv"])).toBe("json");
        expect(reportFormatOf("*/*", ["json", "csv"])).toBe("json");
    });

    it("serves CSV for text/csv, following the header's quality order", () => {
        expect(reportFormatOf("text/csv", ["json", "csv"])).toBe("csv");
        expect(reportFormatOf("application/json;q=0.5, text/csv", ["json", "csv"])).toBe("csv");
        expect(reportFormatOf("text/csv;q=0.4, application/json;q=0.9", ["json", "csv"])).toBe("json");
        expect(reportFormatOf("application/pdf, text/csv;q=0.8", ["json", "csv"])).toBe("csv");
    });

    it("serves xlsx for its media type, in the header's quality order among several formats", () => {
        const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        const served = ["json", "csv", "xlsx"] as const;
        expect(reportFormatOf(XLSX, served)).toBe("xlsx");
        expect(reportFormatOf(`text/csv;q=0.5, ${XLSX};q=0.9`, served)).toBe("xlsx");
        expect(reportFormatOf(`${XLSX};q=0.2, text/csv`, served)).toBe("csv");
        expect(() => reportFormatOf(XLSX, ["json", "csv"])).toThrow(expect.objectContaining({ status: 406 }));
    });

    it("serves the first format of a type for its wildcard", () => {
        expect(reportFormatOf("text/*", ["json", "csv"])).toBe("csv");
        expect(reportFormatOf("application/*", ["json", "csv"])).toBe("json");
        expect(reportFormatOf("text/*;q=0.9, application/json;q=0.5", ["json", "csv"])).toBe("csv");
    });

    it("answers 406 REPORT_FORMAT_NOT_ACCEPTABLE to anything else", () => {
        for (const accept of ["application/pdf", "text/html", "text/csv;q=0", "image/*"]) {
            expect(() => reportFormatOf(accept, ["json", "csv"])).toThrow(
                expect.objectContaining({ status: 406, code: "REPORT_FORMAT_NOT_ACCEPTABLE" }),
            );
        }
        expect(() => reportFormatOf("application/json", ["csv"])).toThrow(expect.objectContaining({ status: 406 }));
    });
});
