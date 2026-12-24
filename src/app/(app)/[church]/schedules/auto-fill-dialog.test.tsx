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

function previewWith(personName: string) {
    return {
        scope: "month",
        month: "2028-11",
        service: null,
        ministries: [{ ministryId: MUSIC, name: "Music", icon: "music", color: "violet" }],
        variant: 0,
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
    // The preview shows a moment before the reading ends
    await waitFor(() => expect(apply).toBeEnabled());
    await user.click(apply);
    expect(await screen.findByText(/Davi/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
});
