import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { markNotificationReadAction } from "@/app/(app)/notifications/actions";
import { type BellNotification, NotificationBell } from "./notification-bell";

const push = vi.fn();
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ push }) }));
vi.mock("@/app/(app)/notifications/actions", () => ({ markNotificationReadAction: vi.fn(), markAllNotificationsReadAction: vi.fn() }));

const reminder: BellNotification = {
    id: "n1",
    kind: "reminder",
    days: 2,
    swap: null,
    churchExport: null,
    church: { id: "c1", slug: "central", name: "Central" },
    assignments: [],
    read: false,
    createdAt: "2028-01-01T10:00:00.000Z",
};

// sonner keeps its toasts between renders
afterEach(() => void toast.dismiss());

beforeEach(() => push.mockReset());

async function openNotification() {
    renderWithIntl(
        <>
            <NotificationBell unread={1} notifications={[reminder]} />
            <Toaster />
        </>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Notifications/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Unread/i }));
}

it("stays on the page when a Notification is opened without a connection", async () => {
    vi.mocked(markNotificationReadAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await openNotification();
    expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
});

it("opens the page even when marking the Notification as read is refused", async () => {
    vi.mocked(markNotificationReadAction).mockResolvedValueOnce({ ok: false, error: "Too many requests" });
    await openNotification();
    expect(await screen.findByText("Too many requests")).toBeInTheDocument();
    expect(push).toHaveBeenCalledExactlyOnceWith("/central");
});
