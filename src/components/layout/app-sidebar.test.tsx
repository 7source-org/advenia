import { screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { renderWithIntl } from "@test/helpers/render";
import type { ShellChurch } from "./app-shell";
import { AppSidebar } from "./app-sidebar";
import { NavigationProvider } from "./link-pending";

const pathname = vi.hoisted(() => ({ current: "/central" }));
vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    usePathname: () => pathname.current,
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const churches: ShellChurch[] = [
    {
        slug: "central",
        name: "Central Church",
        churchRoles: ["churchAdministrator"],
        hasPendingPersonalAction: false,
    },
];

const user = { name: "Ana", email: "ana@example.org", image: null, role: "user" as const };

beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
});

function renderSidebar(path: string) {
    pathname.current = path;
    return renderWithIntl(
        <NavigationProvider>
            <SidebarProvider>
                <AppSidebar user={user} churches={churches} visitingChurchRoles={[]} />
            </SidebarProvider>
        </NavigationProvider>,
    );
}

it("exposes the menu as a named navigation landmark with labeled lists and marks the current page", () => {
    renderSidebar("/central/ministries");

    const nav = screen.getByRole("navigation", { name: "Menu" });
    expect(within(nav).getByRole("list", { name: "Central Church" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Ministries" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
    expect(within(nav).getByRole("link", { name: "People" })).not.toHaveAttribute("aria-current");
});

it("marks the parent item as current on a page below it", () => {
    renderSidebar("/central/ministries/min-1");

    const nav = screen.getByRole("navigation", { name: "Menu" });
    expect(within(nav).getByRole("link", { name: "Ministries" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
});
