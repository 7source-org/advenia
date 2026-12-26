import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { MonthPublishPreview } from "@/features/schedules/schemas";
import { previewMonthlyPublicationAction, publishMonthSchedulesAction } from "./actions";
import { PublishMonthDialog } from "./publish-month-dialog";

vi.mock("./actions", () => ({ previewMonthlyPublicationAction: vi.fn(), publishMonthSchedulesAction: vi.fn() }));

const music = { ministryId: "music", name: "Music" };
const welcome = { ministryId: "welcome", name: "Welcome" };
const read = vi.mocked(previewMonthlyPublicationAction);
const publish = vi.mocked(publishMonthSchedulesAction);
type Answer = Awaited<ReturnType<typeof previewMonthlyPublicationAction>>;

const refused: Answer = { ok: false, error: "Too many requests", code: "TOO_MANY_REQUESTS" };

function previewOf(ministry: typeof music, serviceName: string): Answer {
    const data: MonthPublishPreview = {
        month: "2028-11",
        ministry,
        ready: [
            {
                scheduleId: `${ministry.ministryId}-schedule`,
                serviceId: "service",
                fingerprint: `${ministry.ministryId}-fingerprint`,
                service: {
                    name: serviceName,
                    localDate: "2028-11-04",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                } as MonthPublishPreview["ready"][number]["service"],
                assignmentCount: 1,
                vacancies: 0,
                excess: 0,
                confirmationDeadline: null,
                conflicts: [],
            },
        ],
        blocked: [],
    };
    return { ok: true, data };
}

/** An answer the test gives when it wants. */
function later() {
    let answer!: (value: Answer) => void;
    const promise = new Promise<Answer>((resolve) => (answer = resolve));
    return { promise, answer };
}

async function openDialog() {
    const user = userEvent.setup();
    renderWithIntl(<PublishMonthDialog churchId="c1" month="2028-11" ministries={[music, welcome]} />);
    await user.click(screen.getByRole("button", { name: "Publish month" }));
    return user;
}

const publishButton = () => screen.getByRole("button", { name: /^Publish \d+ Schedule/ });

async function chooseMinistry(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(screen.getByRole("combobox", { name: "Ministry" }));
    await user.click(await screen.findByRole("option", { name }));
}

beforeEach(() => {
    read.mockReset();
    publish.mockReset();
});

describe("PublishMonthDialog", () => {
    it("clears the preview at once when another Ministry is chosen", async () => {
        const answer = later();
        read.mockResolvedValueOnce(previewOf(music, "Choir Sabbath")).mockReturnValueOnce(answer.promise);
        const user = await openDialog();
        await screen.findByText("Choir Sabbath");

        await chooseMinistry(user, "Welcome");

        expect(screen.queryByText("Choir Sabbath")).not.toBeInTheDocument();
        expect(publishButton()).toBeDisabled();
        answer.answer(previewOf(welcome, "Door Sabbath"));
        expect(await screen.findByText("Door Sabbath")).toBeInTheDocument();
    });

    it("publishes nothing when the chosen Ministry cannot be read, and reads it again on request", async () => {
        read.mockResolvedValueOnce(previewOf(music, "Choir Sabbath"))
            .mockResolvedValueOnce(refused)
            .mockResolvedValueOnce(previewOf(welcome, "Door Sabbath"));
        const user = await openDialog();
        await screen.findByText("Choir Sabbath");
        await chooseMinistry(user, "Welcome");

        expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests");
        expect(screen.queryByText("Choir Sabbath")).not.toBeInTheDocument();
        expect(publishButton()).toBeDisabled();
        await user.click(publishButton());
        expect(publish).not.toHaveBeenCalled();

        await user.click(screen.getByRole("button", { name: "Try again" }));
        expect(await screen.findByText("Door Sabbath")).toBeInTheDocument();
        expect(read).toHaveBeenLastCalledWith("c1", "2028-11", "welcome");
    });

    it("names the Ministry of the preview", async () => {
        read.mockResolvedValueOnce(previewOf(music, "Choir Sabbath"));
        await openDialog();

        const preview = await screen.findByRole("region", { name: "Music" });
        expect(within(preview).getByText("Choir Sabbath")).toBeInTheDocument();
    });

    it("ignores a late answer for the Ministry chosen before", async () => {
        const [late, current] = [later(), later()];
        read.mockReturnValueOnce(late.promise).mockReturnValueOnce(current.promise);
        const user = await openDialog();
        await chooseMinistry(user, "Welcome");

        current.answer(previewOf(welcome, "Door Sabbath"));
        await screen.findByText("Door Sabbath");
        late.answer(previewOf(music, "Choir Sabbath"));
        await waitFor(() => expect(screen.getByRole("region", { name: "Welcome" })).toBeInTheDocument());
        await late.promise;
        await new Promise((resolve) => setTimeout(resolve));

        expect(screen.queryByText("Choir Sabbath")).not.toBeInTheDocument();
        publish.mockResolvedValueOnce({ ok: true, data: { published: [] } } as never);
        await user.click(publishButton());
        expect(publish).toHaveBeenCalledExactlyOnceWith("c1", expect.objectContaining({ ministryId: "welcome" }));
    });

    it("can be closed while it reads, and opens again with a new preview", async () => {
        const late = later();
        read.mockReturnValueOnce(late.promise).mockResolvedValueOnce(previewOf(music, "Choir Sabbath, today"));
        const user = await openDialog();
        await user.click(screen.getByRole("button", { name: "Cancel" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

        await user.click(screen.getByRole("button", { name: "Publish month" }));
        await screen.findByText("Choir Sabbath, today");
        late.answer(refused);
        await late.promise;
        await new Promise((resolve) => setTimeout(resolve));

        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(screen.getByText("Choir Sabbath, today")).toBeInTheDocument();
    });

    it("shows an error with Try again when the first read fails for a single Ministry", async () => {
        read.mockResolvedValueOnce(refused).mockResolvedValueOnce(previewOf(music, "Choir Sabbath"));
        const user = userEvent.setup();
        renderWithIntl(<PublishMonthDialog churchId="c1" month="2028-11" ministries={[music]} />);

        await user.click(screen.getByRole("button", { name: "Publish month" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests");

        await user.click(screen.getByRole("button", { name: "Try again" }));
        expect(await screen.findByText("Choir Sabbath")).toBeInTheDocument();
    });

    it("announces the result in one short sentence", async () => {
        read.mockResolvedValueOnce(previewOf(music, "Choir Sabbath"));
        await openDialog();
        await screen.findByText("Choir Sabbath");

        expect(within(screen.getByRole("dialog")).getByRole("status")).toHaveTextContent("1 Draft ready to publish.");
    });

    it("refuses to apply a stale preview without a replacement and offers a new one", async () => {
        read.mockResolvedValueOnce(previewOf(music, "Choir Sabbath")).mockResolvedValueOnce(previewOf(music, "Fresh Sabbath"));
        publish.mockResolvedValueOnce({ ok: false, error: "Changed", code: "SCHEDULE_PREVIEW_STALE" });
        const user = await openDialog();
        await screen.findByText("Choir Sabbath");

        await user.click(publishButton());
        const dialog = screen.getByRole("dialog");
        expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
        expect(publishButton()).toBeDisabled();

        await user.click(within(dialog).getByRole("button", { name: "Try again" }));
        expect(await within(dialog).findByText("Fresh Sabbath")).toBeInTheDocument();
        expect(publishButton()).toBeEnabled();
    });
});
