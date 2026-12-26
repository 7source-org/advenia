import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { markNotificationReadAction } from "@/app/(app)/notifications/actions";
import { NavigationProvider } from "./link-pending";
import { type BellNotification, NotificationBell } from "./notification-bell";

const push = vi.fn();
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ push }) }));
vi.mock("@/app/(app)/notifications/actions", () => ({ markNotificationReadAction: vi.fn(), markAllNotificationsReadAction: vi.fn() }));

// Outside the build `next/link` is the Pages Router's, which does not call `onNavigate`. Mirror App Router's link:
// run caller's `onClick`, stop if prevented or modified (Ctrl/Cmd/Shift/Alt), otherwise prevent default and call `onNavigate`.
vi.mock("next/link", () => ({
    default: ({
        onClick,
        onNavigate,
        prefetch: _prefetch,
        ...props
    }: React.ComponentProps<"a"> & { prefetch?: boolean; onNavigate?: (event: { preventDefault: () => void }) => void }) => (
        <a
            {...props}
            onClick={(event) => {
                onClick?.(event);
                if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
                    return;
                }
                event.preventDefault();
                onNavigate?.({ preventDefault: () => undefined });
            }}
        />
    ),
}));

const reminder: BellNotification = {
    id: "n1",
    kind: "reminder",
    path: "/central",
    churchName: "Central",
    count: 2,
    assignmentsChanged: false,
    swapKind: null,
    voidReason: null,
    firstAssignment: null,
    read: false,
    createdAt: "2028-01-01T10:00:00.000Z",
};

// sonner keeps its toasts between renders
afterEach(() => void toast.dismiss());

beforeEach(() => {
    push.mockReset();
    vi.mocked(markNotificationReadAction).mockReset();
});

async function openMenu(notification: BellNotification = reminder) {
    renderWithIntl(
        <NavigationProvider>
            <NotificationBell unread={notification.read ? 0 : 1} notifications={[notification]} />
            <Toaster />
        </NavigationProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Notifications/ }));
    return screen.findByRole("menuitem", { name: /Central/i });
}

it("navigates without waiting for marking the Notification as read", async () => {
    vi.mocked(markNotificationReadAction).mockReturnValueOnce(new Promise(() => undefined));
    const item = await openMenu();
    await userEvent.click(item);
    expect(push).toHaveBeenCalledExactlyOnceWith("/central");
    expect(markNotificationReadAction).toHaveBeenCalledExactlyOnceWith("n1");
});

it("still navigates when marking the Notification as read fails without a connection", async () => {
    vi.mocked(markNotificationReadAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const item = await openMenu();
    await userEvent.click(item);
    expect(push).toHaveBeenCalledExactlyOnceWith("/central");
    expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
});

it("still navigates when marking the Notification as read is refused", async () => {
    vi.mocked(markNotificationReadAction).mockResolvedValueOnce({ ok: false, error: "Too many requests" });
    const item = await openMenu();
    await userEvent.click(item);
    expect(push).toHaveBeenCalledExactlyOnceWith("/central");
    expect(await screen.findByText("Too many requests")).toBeInTheDocument();
});

it.each([
    ["Ctrl+click", { ctrlKey: true }],
    ["Cmd+click", { metaKey: true }],
])("lets %s open a new tab and still marks the Notification as read", async (_label, modifier) => {
    vi.mocked(markNotificationReadAction).mockResolvedValueOnce({ ok: true, data: undefined });
    const item = await openMenu();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, ...modifier });
    fireEvent(item, click);
    expect(click.defaultPrevented).toBe(false);
    expect(push).not.toHaveBeenCalled();
    expect(markNotificationReadAction).toHaveBeenCalledExactlyOnceWith("n1");
});

it("navigates without writing again when the Notification is already read", async () => {
    const item = await openMenu({ ...reminder, read: true });
    await userEvent.click(item);
    expect(push).toHaveBeenCalledExactlyOnceWith("/central");
    expect(markNotificationReadAction).not.toHaveBeenCalled();
});
