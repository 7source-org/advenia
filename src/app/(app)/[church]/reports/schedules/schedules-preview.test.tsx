import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { SchedulesPreview } from "./schedules-preview";

// PDF.js needs a real canvas and worker: the e2e specs show a PDF with it. Here it opens files of as many pages as bytes
const pdf = vi.hoisted(() => ({ startWorker: vi.fn(), stopWorker: vi.fn() }));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
    GlobalWorkerOptions: {},
    PDFWorker: class {
        constructor() {
            pdf.startWorker();
        }
        destroy = pdf.stopWorker;
    },
    getDocument: ({ data }: { data: Uint8Array }) => ({
        promise: Promise.resolve({ numPages: data.length }),
        destroy: async () => {},
    }),
}));

const path = "/api/v1/churches/c1/reports/schedules?from=2028-06-01&to=2028-06-30";
const refused = (status: number, code: string) => Response.json({ error: { code, message: "Refused" } }, { status });
const fourPages = () => new Response(new Uint8Array(4));

/** The route answers with each of these in turn. */
function answers(...responses: (Response | Promise<Response>)[]) {
    const fetch = vi.fn(async () => responses.shift()!);
    vi.stubGlobal("fetch", fetch);
    return fetch;
}

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe("SchedulesPreview", () => {
    it("asks the Report's route for the PDF and shows it", async () => {
        const fetch = answers(fourPages());
        renderWithIntl(<SchedulesPreview path={path} />);

        expect(screen.getByRole("status")).toHaveTextContent("Loading the Report…");
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Page 1 of 4"));
        expect(fetch).toHaveBeenCalledExactlyOnceWith(path, expect.objectContaining({ headers: { Accept: "application/pdf" } }));
    });

    it("loads the viewer and starts its worker while the PDF is on its way", async () => {
        let arrive = (_: Response) => {};
        answers(new Promise<Response>((resolve) => (arrive = resolve)));
        const { unmount } = renderWithIntl(<SchedulesPreview path={path} />);

        await waitFor(() => expect(pdf.startWorker).toHaveBeenCalledOnce());
        expect(screen.getByRole("status")).toHaveTextContent("Loading the Report…");

        arrive(fourPages());
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Page 1 of 4"));
        expect(pdf.startWorker).toHaveBeenCalledOnce();
        unmount();
        await waitFor(() => expect(pdf.stopWorker).toHaveBeenCalledOnce());
    });

    it.each([
        ["is refused", () => refused(429, "TOO_MANY_REQUESTS"), "Too many Reports in a minute: wait a minute and try again."],
        ["is refused", () => refused(400, "REPORT_PERIOD_TOO_LONG"), "A Report covers at most one year: shorten the period"],
        ["does not arrive", () => new Response("gone", { status: 502 }), "The Report could not be shown. Try again."],
    ])("says why when the PDF %s, and tries again", async (_, response, message) => {
        const fetch = answers(response(), fourPages());
        renderWithIntl(<SchedulesPreview path={path} />);

        await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(message));
        await userEvent.click(screen.getByRole("button", { name: "Try again" }));
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Page 1 of 4"));
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("tries again when the viewer itself does not load", async () => {
        pdf.startWorker.mockImplementationOnce(() => {
            throw new Error("Failed to load chunk");
        });
        answers(fourPages(), fourPages());
        renderWithIntl(<SchedulesPreview path={path} />);

        await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The Report could not be shown. Try again."));
        await userEvent.click(screen.getByRole("button", { name: "Try again" }));
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Page 1 of 4"));
    });
});
