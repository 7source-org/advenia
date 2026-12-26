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

it("the root error page has a main landmark and the app error page does not nest one", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { unmount } = renderWithIntl(<RootErrorPage error={new Error("root failed")} retry={vi.fn()} />);
    const main = screen.getByRole("main");
    expect(main).toHaveAttribute("id", "content");
    expect(main).toHaveAttribute("tabindex", "-1");
    unmount();

    renderWithIntl(<AppErrorPage error={new Error("app failed")} retry={vi.fn()} />);
    expect(screen.queryByRole("main")).toBeNull();
});
