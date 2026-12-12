import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { SchedulesPreview } from "./schedules-preview";

// PDF.js needs a real canvas and worker: the e2e specs show a PDF with it
vi.mock("@/components/pdf-viewer", () => ({
    PdfViewer: ({ file }: { file: Uint8Array }) => <output data-testid="pdf">{file.length}</output>,
}));

const path = "/api/v1/churches/c1/reports/schedules?from=2028-06-01&to=2028-06-30";
const refused = (status: number, code: string) => Response.json({ error: { code, message: "Refused" } }, { status });

afterEach(() => vi.unstubAllGlobals());

describe("SchedulesPreview", () => {
    it("asks the Report's route for the PDF and shows it", async () => {
        const fetch = vi.fn(async () => new Response(new Uint8Array(4)));
        vi.stubGlobal("fetch", fetch);

        renderWithIntl(<SchedulesPreview path={path} />);

        expect(screen.getByRole("status")).toHaveTextContent("Loading the Report…");
        expect(await screen.findByTestId("pdf")).toHaveTextContent("4");
        expect(fetch).toHaveBeenCalledExactlyOnceWith(path, expect.objectContaining({ headers: { Accept: "application/pdf" } }));
    });

    it.each([
        [refused(429, "TOO_MANY_REQUESTS"), "Too many Reports in a minute: wait a minute and try again."],
        [refused(400, "REPORT_PERIOD_TOO_LONG"), "A Report covers at most one year: shorten the period"],
        [new Response("gone", { status: 502 }), "The Report could not be shown. Try again."],
    ])("says why there is no Report", async (response, message) => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => response),
        );

        renderWithIntl(<SchedulesPreview path={path} />);

        await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(message));
    });
});
