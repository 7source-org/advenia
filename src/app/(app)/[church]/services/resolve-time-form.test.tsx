import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { Service } from "@/features/services/schemas";
import { resolveServiceTimeAction } from "./actions";
import { ResolveTimeDialog } from "./resolve-time-dialog";
// Loaded on demand: here beforehand, so that no test waits for it to compile
import "./resolve-time-form";

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({ resolveServiceTimeAction: vi.fn() }));

const MISSING = "Choose at least one time to resolve";
const repeated = { reason: "repeated" as const, offsets: ["-04:00", "-05:00"] };
const skipped = { reason: "skipped" as const, offsets: [] };

async function open(pendingTimes: Service["pendingTimes"]) {
    const user = userEvent.setup();
    renderWithIntl(
        <ResolveTimeDialog
            churchId="c1"
            service={{ id: "s1", name: "Vigil", timeZone: "America/New_York", version: "v1", pendingTimes }}
        />,
    );
    await user.click(screen.getByRole("button", { name: "Resolve time Vigil" }));
    await user.click(await screen.findByRole("button", { name: "Save time" }));
    return user;
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveServiceTimeAction).mockResolvedValue({ ok: true, data: "resolved" });
});

describe("saving with no time chosen", () => {
    it("says so beside the offsets, with the focus there, and sends nothing", async () => {
        const user = await open({ start: repeated, end: null });

        await waitFor(() => expect(screen.getByRole("group", { name: "Start time" })).toHaveAccessibleDescription(MISSING));
        expect(screen.getByRole("radio", { name: "UTC−04:00" })).toHaveFocus();
        expect(resolveServiceTimeAction).not.toHaveBeenCalled();

        await user.click(screen.getByRole("radio", { name: "UTC−05:00" }));
        await waitFor(() => expect(screen.queryByText(MISSING)).not.toBeInTheDocument());
        await user.click(screen.getByRole("button", { name: "Save time" }));
        const choice = { start: { kind: "offset", offset: "-05:00" } };
        await waitFor(() => expect(resolveServiceTimeAction).toHaveBeenCalledWith("c1", "s1", choice, "v1"));
    });

    it("says so beside the end when only the end is pending", async () => {
        await open({ start: null, end: skipped });
        await waitFor(() => expect(screen.getByLabelText("End time")).toHaveAccessibleDescription(MISSING));
        expect(screen.getByLabelText("End time")).toHaveFocus();
    });

    it("takes it back once the other time is chosen", async () => {
        const user = await open({ start: repeated, end: skipped });
        expect(await screen.findByText(MISSING)).toBeInTheDocument();
        await user.type(screen.getByLabelText("End time"), "03:15");
        await waitFor(() => expect(screen.queryByText(MISSING)).not.toBeInTheDocument());
    });
});
