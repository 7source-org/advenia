import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { MonthSheetsPreview } from "@/features/schedules/schemas";
import { previewMonthSheetsAction } from "./actions";
import { NoticeBoardDialog } from "./notice-board-dialog";

vi.mock("./actions", () => ({ previewMonthSheetsAction: vi.fn() }));

const music = { ministryId: "music", name: "Music" };
const welcome = { ministryId: "welcome", name: "Welcome" };
const read = vi.mocked(previewMonthSheetsAction);
type Answer = Awaited<ReturnType<typeof previewMonthSheetsAction>>;

const service = (id: string, name: string) =>
    ({
        id,
        name,
        localDate: "2028-11-04",
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        timeStatus: "resolved",
    }) as MonthSheetsPreview["published"][number];

function previewWith(published: MonthSheetsPreview["published"], unpublished: MonthSheetsPreview["unpublished"] = []): Answer {
    return { ok: true, data: { published, unpublished } };
}

function later() {
    let answer!: (value: Answer) => void;
    const promise = new Promise<Answer>((resolve) => (answer = resolve));
    return { promise, answer };
}

beforeEach(() => {
    read.mockReset();
});

describe("NoticeBoardDialog", () => {
    it("shows an error with Try again when reading fails, even with one Ministry", async () => {
        read.mockResolvedValueOnce({ ok: false, error: "No connection. Try again.", code: "NO_CONNECTION" }).mockResolvedValueOnce(
            previewWith([service("s1", "Sabbath")]),
        );
        const user = userEvent.setup();
        renderWithIntl(<NoticeBoardDialog churchId="c1" month="2028-11" ministries={[music]} wholeMonth={false} />);

        await user.click(screen.getByRole("button", { name: "Notice board" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("No connection. Try again.");

        await user.click(screen.getByRole("button", { name: "Try again" }));
        expect(await screen.findByRole("button", { name: "Download PDF" })).toBeInTheDocument();
    });

    it("discards the preview and ignores a late answer when another option is chosen", async () => {
        const late = later();
        const current = later();
        read.mockReturnValueOnce(late.promise).mockReturnValueOnce(current.promise);
        const user = userEvent.setup();
        renderWithIntl(<NoticeBoardDialog churchId="c1" month="2028-11" ministries={[music, welcome]} wholeMonth={false} />);

        await user.click(screen.getByRole("button", { name: "Notice board" }));
        await user.click(screen.getByRole("combobox", { name: "What to print" }));
        await user.click(await screen.findByRole("option", { name: "Welcome" }));

        current.answer(previewWith([], [{ service: service("s2", "Welcome Service"), ministries: [welcome] }]));
        expect(await screen.findByText(/Welcome Service/)).toBeInTheDocument();

        late.answer(previewWith([], [{ service: service("s1", "Stale Music Service"), ministries: [music] }]));
        await late.promise;
        await new Promise((resolve) => setTimeout(resolve));
        expect(screen.queryByText(/Stale Music Service/)).not.toBeInTheDocument();
    });

    it("can be closed while reading and ignores a late answer on reopening", async () => {
        const late = later();
        read.mockReturnValueOnce(late.promise).mockResolvedValueOnce(previewWith([service("s2", "Fresh Service")]));
        const user = userEvent.setup();
        renderWithIntl(<NoticeBoardDialog churchId="c1" month="2028-11" ministries={[music]} wholeMonth={false} />);

        await user.click(screen.getByRole("button", { name: "Notice board" }));
        await user.click(screen.getByRole("button", { name: "Cancel" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

        late.answer({ ok: false, error: "Old failure" });
        await late.promise;
        await new Promise((resolve) => setTimeout(resolve));

        await user.click(screen.getByRole("button", { name: "Notice board" }));
        expect(await screen.findByRole("button", { name: "Download PDF" })).toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("announces the result in one short sentence, not as the whole list", async () => {
        read.mockResolvedValueOnce(
            previewWith([service("s1", "Sabbath")], [{ service: service("s2", "Wednesday Prayer"), ministries: [music] }]),
        );
        const user = userEvent.setup();
        renderWithIntl(<NoticeBoardDialog churchId="c1" month="2028-11" ministries={[music]} wholeMonth={false} />);

        await user.click(screen.getByRole("button", { name: "Notice board" }));
        const dialog = screen.getByRole("dialog");
        await within(dialog).findByText(/Wednesday Prayer/);

        const status = within(dialog).getByRole("status");
        expect(status).toHaveTextContent("1 published Service ready to print.");
        expect(status).not.toHaveTextContent("Wednesday Prayer");
    });
});
