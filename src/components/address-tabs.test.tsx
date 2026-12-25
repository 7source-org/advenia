import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { AddressTabs, useAddressTab } from "./address-tabs";
import { TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

const { replace, search } = vi.hoisted(() => ({ replace: vi.fn(), search: { now: "" } }));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace }),
    useSearchParams: () => new URLSearchParams(search.now),
}));

/** The address as the browser has it, for `AddressTabs` to change, and as Next.js gives it to the page once it was read. */
function visit(query: string) {
    window.history.replaceState(null, "", `/central/settings${query}`);
    search.now = query;
}
const text = { tabs: "Settings", general: "General", export: "Export", field: "Deadline", exports: "Exports" };
const page = () => (
    <AddressTabs tabs={["general", "export"]}>
        <TabsList aria-label={text.tabs}>
            <TabsTrigger value="general">{text.general}</TabsTrigger>
            <TabsTrigger value="export">{text.export}</TabsTrigger>
        </TabsList>
        <TabsContent value="general" keepMounted>
            <input aria-label={text.field} />
        </TabsContent>
        <TabsContent value="export" keepMounted>
            {text.exports}
        </TabsContent>
    </AddressTabs>
);
const open = () => screen.getByRole("tab", { selected: true });

beforeEach(() => {
    replace.mockReset();
    visit("");
});
afterEach(() => vi.restoreAllMocks());

it("opens another tab at once and puts it in the address in place of the last one, with the rest of it", async () => {
    visit("?export=e1");
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(page());
    expect(open()).toHaveTextContent("General");
    await user.type(screen.getByLabelText("Deadline"), "5");

    await user.click(screen.getByRole("tab", { name: "Export" }));
    expect(open()).toHaveTextContent("Export");
    expect(replace).toHaveBeenLastCalledWith("/central/settings?export=e1&tab=export", { scroll: false });
    visit("?export=e1&tab=export");
    rerender(page());
    expect(open()).toHaveTextContent("Export");

    await user.click(screen.getByRole("tab", { name: "General" }));
    expect(replace).toHaveBeenLastCalledWith("/central/settings?export=e1", { scroll: false });
    expect(screen.getByLabelText("Deadline")).toHaveValue("5");
});

it("opens the tab of a link followed from the same page, and the first one for a tab this person does not have", () => {
    const { rerender } = renderWithIntl(page());
    visit("?tab=export");
    rerender(page());
    expect(open()).toHaveTextContent("Export");
    visit("?tab=billing");
    rerender(page());
    expect(open()).toHaveTextContent("General");
});

it("still changes tab without a connection, and leaves the address alone", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    renderWithIntl(page());
    await userEvent.click(screen.getByRole("tab", { name: "Export" }));
    expect(open()).toHaveTextContent("Export");
    expect(replace).not.toHaveBeenCalled();
});

it("opens the tab the page chose when the address names none, and leaves that one out of it", async () => {
    visit("?task=t1");
    function Chat() {
        const [tab, change] = useAddressTab(["general", "export"], "export");
        return (
            <button type="button" onClick={() => change(tab === "export" ? "general" : "export")}>
                {tab}
            </button>
        );
    }
    renderWithIntl(<Chat />);
    await userEvent.click(screen.getByRole("button", { name: "export" }));
    expect(replace).toHaveBeenLastCalledWith("/central/settings?task=t1&tab=general", { scroll: false });
    window.history.replaceState(null, "", "/central/settings?task=t1&tab=general");
    await userEvent.click(screen.getByRole("button", { name: "general" }));
    expect(replace).toHaveBeenLastCalledWith("/central/settings?task=t1", { scroll: false });
});
