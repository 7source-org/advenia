import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { MinistryFilter } from "./ministry-filter";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
    useRouter: () => router,
    usePathname: () => "/central/schedules",
    useSearchParams: () => new URLSearchParams(address.query),
}));

const ministries = [
    { ministryId: "music", name: "Music" },
    { ministryId: "sound", name: "Sound" },
];
const ui = (month: string, selected?: string) => <MinistryFilter month={month} selected={selected} ministries={ministries} />;
const field = () => screen.getByRole("combobox", { name: "Ministry" });
const asked = () => router.replace.mock.calls.map(([href]) => href);

beforeEach(() => {
    vi.resetAllMocks();
    address.query = "";
});

it("asks for the month on screen from its first page, and all Ministries leave the address", async () => {
    const user = userEvent.setup();
    address.query = "month=2028-11&page=2";
    renderWithIntl(ui("2028-11"));
    await user.selectOptions(field(), "Sound");
    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.selectOptions(field(), "All ministries");
    await user.click(screen.getByRole("button", { name: "Filter" }));
    expect(asked()).toEqual(["/central/schedules?month=2028-11&ministryId=sound", "/central/schedules?month=2028-11"]);
});

it("follows a page changed elsewhere, and keeps a choice made while one's own filter opens", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(ui("2028-11"));
    await user.selectOptions(field(), "Sound");
    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.selectOptions(field(), "Music");
    await act(async () => rerender(ui("2028-11", "sound")));
    expect(field()).toHaveValue("music");

    // The next month still shows Sound: a choice nobody asked for goes away
    await act(async () => rerender(ui("2028-12", "sound")));
    expect(field()).toHaveValue("sound");
    await act(async () => rerender(ui("2028-12")));
    expect(field()).toHaveValue("");
});
