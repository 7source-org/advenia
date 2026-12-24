import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import messages from "../../messages/en.json";
import { AddressSearch } from "./address-search";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
    useRouter: () => router,
    usePathname: () => "/central/ministries",
    useSearchParams: () => new URLSearchParams(address.query),
}));

const t = messages.Ministries;
const ui = () => <AddressSearch label={t.search} placeholder={t.searchPlaceholder} submitLabel={t.searchSubmit} />;
const box = () => screen.getByRole("searchbox", { name: "Search Ministries" });
const asked = () => router.replace.mock.calls.map(([href]) => href);

beforeEach(() => {
    vi.resetAllMocks();
    address.query = "sort=name%3Adesc&page=3";
});

it("searches from the first page with the rest of the address, and an empty text ends the search", async () => {
    const user = userEvent.setup();
    renderWithIntl(ui());
    await user.type(box(), "  mus {Enter}");
    await user.clear(box());
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(asked()).toEqual(["/central/ministries?sort=name%3Adesc&search=mus", "/central/ministries?sort=name%3Adesc"]);
});

it("follows an address changed elsewhere, and keeps what is typed while one's own search opens", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(ui());
    await user.type(box(), "mus{Enter}ic");
    address.query = "search=mus";
    await act(async () => rerender(ui()));
    expect(box()).toHaveValue("music");

    address.query = "";
    await act(async () => rerender(ui()));
    expect(box()).toHaveValue("");
});
