import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { PeopleTable } from "./people-table";
import type { PersonRow } from "./person-view";

const address = vi.hoisted(() => ({ query: "sort=name:desc", reads: 0 }));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn() }),
    usePathname: () => "/central/people",
    useSearchParams: () => {
        address.reads++;
        return new URLSearchParams(address.query);
    },
}));

const data = ["Ana", "Bruno", "Carla"].map((name): PersonRow => ({
    id: name,
    name,
    photo: null,
    churchOffice: null,
    contact: null,
    ministries: [],
    active: true,
    guest: false,
    minor: false,
}));
const table = (rows: PersonRow[]) => (
    <PeopleTable data={rows} pagination={{ page: 1, pageSize: 20, total: rows.length }} sort="name:asc" emptyMessage="" />
);

it("a name keeps the focus and its element when the address changes, as opening its Person does", () => {
    const { rerender } = renderWithIntl(table(data));
    const ana = screen.getByRole("link", { name: /Ana/ });
    expect(ana).toHaveAttribute("href", "/central/people?sort=name%3Adesc&person=Ana&tab=data");
    ana.focus();
    address.query = "sort=name:asc&person=Ana";
    rerender(table([...data]));
    expect(ana).toHaveFocus();
    expect(ana).toHaveAttribute("href", "/central/people?sort=name%3Aasc&person=Ana&tab=data");
});

it("reads the address once for the list, whatever the number of names", () => {
    const readsWith = (rows: PersonRow[]) => {
        address.reads = 0;
        renderWithIntl(table(rows)).unmount();
        return address.reads;
    };
    expect(readsWith(data)).toBe(readsWith(data.slice(0, 1)));
});
