import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { AutoFillPreview } from "@/features/schedules/schemas";
import { applyMonthAutoFillAction, previewMonthAutoFillAction, previewSingleAutoFillAction } from "./actions";
import { MonthAutoFillDialog, SingleAutoFillDialog } from "./auto-fill-dialog";

vi.mock("./actions", () => ({
    applyMonthAutoFillAction: vi.fn(),
    applySingleAutoFillAction: vi.fn(),
    previewMonthAutoFillAction: vi.fn(),
    previewSingleAutoFillAction: vi.fn(),
}));

const SERVICE = "6b1f0a52-3f0e-4c5e-9d2f-0a1b2c3d4e5f";
const MUSIC = "7c2a1b63-4a1f-4d6f-8e3a-1b2c3d4e5f60";
const WELCOME = "9e4c3d85-6c3a-4f8a-8a5c-3d4e5f607182";
const PERSON = "8d3b2c74-5b2f-4e7f-9f4b-2c3d4e5f6071";
const service = {
    id: SERVICE,
    name: "Vigil",
    localDate: "2028-11-04",
    startTime: "20:00",
    endTime: "21:00",
    endsNextDay: false,
    timeZone: "UTC",
    status: "scheduled" as const,
    timeStatus: "resolved" as const,
    hasStarted: false,
};
const about = { serviceId: SERVICE, ministryId: MUSIC, ministryName: "Music", service };

type PreviewAnswer = Awaited<ReturnType<typeof previewMonthAutoFillAction>>;
type ApplyAnswer = Awaited<ReturnType<typeof applyMonthAutoFillAction>>;

function later<T>() {
    let answer!: (value: T) => void;
    const promise = new Promise<T>((resolve) => (answer = resolve));
    return { promise, answer };
}

function previewWith(personName: string, variant = 0) {
    return {
        scope: "month",
        month: "2028-11",
        service: null,
        ministries: [{ ministryId: MUSIC, name: "Music", icon: "music", color: "violet" }],
        variant,
        fingerprint: "a".repeat(64),
        proposals: [
            {
                service,
                ministry: { ministryId: MUSIC, name: "Music", icon: "music", color: "violet" },
                assignments: [
                    {
                        positionId: "p1",
                        positionName: "Choir",
                        personId: PERSON,
                        personName,
                        awaitingConsent: false,
                        sameDayWarning: false,
                    },
                ],
            },
        ],
        unfilled: [{ ...about, positionId: "p2", positionName: "Piano", count: 1, reason: "noQualifiedPeople" }],
        skipped: [{ ...about, positionId: null, positionName: null, reason: "alreadyPublished" }],
        proposedCount: 1,
        unfilledCount: 1,
        skippedCount: 1,
    } as unknown as AutoFillPreview;
}

// Loaded on demand: here beforehand, so that no test waits for them to compile
beforeAll(() => import("@/features/schedules/schemas"));

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(previewSingleAutoFillAction).mockResolvedValue({ ok: true, data: previewWith("Grace") });
    vi.mocked(previewMonthAutoFillAction).mockResolvedValue({ ok: true, data: previewWith("Grace") });
});

async function openMonth() {
    const user = userEvent.setup();
    renderWithIntl(<MonthAutoFillDialog churchId="c1" month="2028-11" ministries={[{ ministryId: MUSIC, name: "Music" }]} />);
    await user.click(screen.getByRole("button", { name: "Auto-fill" }));
    await screen.findByText(/Grace/);
    return user;
}

it("says the Service and the Ministry of each item of a month", async () => {
    await openMonth();
    const sections = screen.getAllByRole("region");
    expect(sections).toHaveLength(3);
    for (const section of sections) {
        expect(section).toHaveTextContent(/Vigil/);
        expect(section).toHaveTextContent(/Music/);
        expect(section).toHaveTextContent(/Nov 4, 2028/);
    }
});

it("does not repeat the Service of a single Schedule", async () => {
    const user = userEvent.setup();
    renderWithIntl(<SingleAutoFillDialog churchId="c1" scheduleKey={{ serviceId: SERVICE, ministryId: MUSIC }} ministryName="Music" />);
    await user.click(screen.getByRole("button", { name: "Auto-fill" }));
    await screen.findByText(/Grace/);
    expect(screen.getAllByRole("region")).toHaveLength(3);
    expect(within(screen.getByRole("dialog")).queryByText(/Vigil/)).not.toBeInTheDocument();
});

it("shows the new preview when the one applied is stale", async () => {
    vi.mocked(applyMonthAutoFillAction).mockResolvedValue({
        ok: false,
        error: "Changed",
        code: "SCHEDULE_PREVIEW_STALE",
        details: { preview: previewWith("Davi") },
    });
    const user = await openMonth();
    const apply = screen.getByRole("button", { name: "Apply to drafts" });
    await waitFor(() => expect(apply).toBeEnabled());
    await user.click(apply);
    expect(await screen.findByText(/Davi/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
});

it("refuses to apply a stale preview without a replacement and offers a new one", async () => {
    vi.mocked(applyMonthAutoFillAction).mockResolvedValueOnce({
        ok: false,
        error: "Changed",
        code: "SCHEDULE_PREVIEW_STALE",
    });
    vi.mocked(previewMonthAutoFillAction)
        .mockResolvedValueOnce({ ok: true, data: previewWith("Grace") })
        .mockResolvedValueOnce({ ok: true, data: previewWith("Davi") });
    const user = await openMonth();
    await user.click(screen.getByRole("button", { name: "Apply to drafts" }));

    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Apply to drafts" })).toBeDisabled();

    await user.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await within(dialog).findByText(/Davi/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Apply to drafts" })).toBeEnabled();
});

it("can be closed while reading and ignores a late answer on reopening", async () => {
    const late = later<PreviewAnswer>();
    vi.mocked(previewMonthAutoFillAction)
        .mockReturnValueOnce(late.promise)
        .mockResolvedValueOnce({ ok: true, data: previewWith("Davi") });
    const user = userEvent.setup();
    renderWithIntl(<MonthAutoFillDialog churchId="c1" month="2028-11" ministries={[{ ministryId: MUSIC, name: "Music" }]} />);

    await user.click(screen.getByRole("button", { name: "Auto-fill" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    late.answer({ ok: true, data: previewWith("Old Grace") });
    await late.promise;
    await new Promise((resolve) => setTimeout(resolve));

    await user.click(screen.getByRole("button", { name: "Auto-fill" }));
    expect(await screen.findByText(/Davi/)).toBeInTheDocument();
    expect(screen.queryByText(/Old Grace/)).not.toBeInTheDocument();
});

it("cannot be closed while applying", async () => {
    const applying = later<ApplyAnswer>();
    vi.mocked(applyMonthAutoFillAction).mockReturnValueOnce(applying.promise);
    const user = await openMonth();

    await user.click(screen.getByRole("button", { name: "Apply to drafts" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    applying.answer({ ok: true, data: { scope: "month", addedCount: 1, skippedCount: 0 } } as unknown as ApplyAnswer);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it("discards the preview and ignores a late answer when another Ministry is chosen", async () => {
    const late = later<PreviewAnswer>();
    const current = later<PreviewAnswer>();
    vi.mocked(previewMonthAutoFillAction).mockReturnValueOnce(late.promise).mockReturnValueOnce(current.promise);
    const user = userEvent.setup();
    renderWithIntl(
        <MonthAutoFillDialog
            churchId="c1"
            month="2028-11"
            ministries={[
                { ministryId: MUSIC, name: "Music" },
                { ministryId: WELCOME, name: "Welcome" },
            ]}
        />,
    );

    await user.click(screen.getByRole("button", { name: "Auto-fill" }));
    await user.click(screen.getByRole("combobox", { name: "Ministry" }));
    await user.click(await screen.findByRole("option", { name: "Welcome" }));

    current.answer({ ok: true, data: previewWith("Welcome Person") });
    expect(await screen.findByText(/Welcome Person/)).toBeInTheDocument();

    late.answer({ ok: true, data: previewWith("Stale All") });
    await late.promise;
    await new Promise((resolve) => setTimeout(resolve));
    expect(screen.queryByText(/Stale All/)).not.toBeInTheDocument();
});

it("announces the result in one short sentence and shows when a suggestion is being replaced", async () => {
    const next = later<PreviewAnswer>();
    vi.mocked(previewMonthAutoFillAction)
        .mockResolvedValueOnce({ ok: true, data: previewWith("Grace", 0) })
        .mockReturnValueOnce(next.promise);
    const user = await openMonth();

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("status")).toHaveTextContent("1 suggestion");

    await user.click(within(dialog).getByRole("button", { name: "Generate another suggestion" }));
    expect(within(dialog).getByText(/Grace/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Apply to drafts" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Generating…" })).toBeInTheDocument();

    next.answer({ ok: true, data: previewWith("Davi", 1) });
    expect(await within(dialog).findByText(/Davi/)).toBeInTheDocument();
    expect(within(dialog).getByRole("status")).toHaveTextContent("1 suggestion");
});

it("shows an error with Try again when reading fails for a single Ministry", async () => {
    vi.mocked(previewMonthAutoFillAction)
        .mockResolvedValueOnce({ ok: false, error: "No connection. Try again.", code: "NO_CONNECTION" })
        .mockResolvedValueOnce({ ok: true, data: previewWith("Grace") });
    const user = userEvent.setup();
    renderWithIntl(<MonthAutoFillDialog churchId="c1" month="2028-11" ministries={[{ ministryId: MUSIC, name: "Music" }]} />);

    await user.click(screen.getByRole("button", { name: "Auto-fill" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("No connection. Try again.");

    await user.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await within(dialog).findByText(/Grace/)).toBeInTheDocument();
});
