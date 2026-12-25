import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { HomeSectionBoundary } from "./home-section-boundary";

const TITLE = "Next Service";
const ARRIVED = "Sabbath worship";
const OTHER_PART = "All caught up";
let broken: boolean;
const refresh = vi.fn();

function NextService() {
    if (broken) throw new Error("read failed");
    return (
        <section aria-labelledby="next">
            <h2 id="next">{ARRIVED}</h2>
        </section>
    );
}

function renderHome() {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React reports what the boundary caught
    renderWithIntl(
        <AppRouterContext value={{ refresh } as unknown as AppRouterInstance}>
            <HomeSectionBoundary title={TITLE} titleId="next">
                <NextService />
            </HomeSectionBoundary>
            <p>{OTHER_PART}</p>
        </AppRouterContext>,
    );
}

beforeEach(() => {
    refresh.mockReset();
    broken = true;
});

it("a part that fails says so in its place and leaves the others", () => {
    renderHome();
    expect(screen.getByRole("region", { name: "Next Service" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("This part of the page could not be loaded. Try again.");
    expect(screen.getByText(OTHER_PART)).toBeVisible();
});

it("Try again reads from the server and leaves the focus on the title of the part that arrives", async () => {
    renderHome();
    refresh.mockImplementation(() => (broken = false));
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresh).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByRole("heading", { name: ARRIVED })).toHaveFocus());
    expect(screen.queryByRole("alert")).toBeNull();
});

it("when it fails again, the focus goes to its title", async () => {
    renderHome();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Next Service" })).toHaveFocus());
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
});
