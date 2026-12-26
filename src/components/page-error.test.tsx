import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import AppErrorPage from "@/app/(app)/error";
import RootErrorPage from "@/app/error";
import GlobalError from "@/app/global-error";

it.each([
    ["inside the app", AppErrorPage],
    ["outside it", RootErrorPage],
    ["in the root layout", GlobalError],
])("Try again on an error %s reads from the server again", async (_place, ErrorPage) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // The page logs it, and the global one renders <html> in a <div>
    const retry = vi.fn();
    renderWithIntl(<ErrorPage error={Object.assign(new Error("read failed"), { digest: "123" })} retry={retry} />);
    expect(screen.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeVisible();
    const digest = screen.getByText("123", { exact: false });
    expect(digest).toBeVisible();
    expect(screen.getByText("123")).toHaveAttribute("translate", "no");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
});

it("the global error page has a title", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderWithIntl(<GlobalError error={new Error("layout failed")} retry={vi.fn()} />);
    expect(document.title).toBe("Something went wrong");
});
