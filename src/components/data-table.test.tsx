import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense, use, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { AddressDataTable, CallbackDataTable, ClientDataTable, type DataTableColumn } from "./data-table";
import { NavigationProvider } from "./layout/link-pending";
import { AddressPager } from "./pager";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
    useRouter: () => router,
    usePathname: () => "/central/people",
    useSearchParams: () => new URLSearchParams(address.query),
}));

// Outside the build `next/link` is the Pages Router's. As the real one, it leaves a click with Ctrl to the browser
vi.mock("next/link", () => ({
    default: ({
        onNavigate,
        onClick,
        prefetch,
        ...props
    }: React.ComponentProps<"a"> & { prefetch?: boolean; onNavigate: (event: { preventDefault: () => void }) => void }) => (
        <a
            {...props}
            data-prefetch={String(prefetch)}
            onClick={(event) => {
                onClick?.(event);
                if (event.defaultPrevented || event.ctrlKey) return;
                event.preventDefault();
                onNavigate({ preventDefault: () => undefined });
            }}
        />
    ),
}));

type Row = { id: string; name: string };
const columns: DataTableColumn<Row>[] = [
    { accessorKey: "name", header: "Name" },
    { id: "note", header: "Note", cell: () => null },
];
const rows = (...names: string[]) => names.map((name): Row => ({ id: name, name }));
const pagination = { page: 2, pageSize: 1, total: 3 };
const sort = { value: "name:asc", fields: ["name"] };

const link = (name: string) => screen.getByRole("link", { name });
const button = (name: string) => screen.getByRole("button", { name });
const busy = () => screen.getByRole("table").closest('[aria-busy="true"]');

beforeEach(() => {
    vi.resetAllMocks();
    address.query = "filter=guests&sort=name%3Adesc&page=2";
});

describe("pages in the address", () => {
    it("links to the pages beside it with the filters and the order, and prefetches neither", () => {
        renderWithIntl(<AddressDataTable columns={columns} data={rows("Ana")} pagination={pagination} />);
        expect(link("Previous")).toHaveAttribute("href", "/central/people?filter=guests&sort=name%3Adesc");
        expect(link("Next")).toHaveAttribute("href", "/central/people?filter=guests&sort=name%3Adesc&page=3");
        for (const name of ["Previous", "Next"]) expect(link(name)).toHaveAttribute("data-prefetch", "false");
        expect(screen.getByText("Page 2 of 3")).toHaveClass("tabular-nums");
        expect(screen.getByRole("navigation", { name: "Pages" })).toContainElement(link("Next"));
    });

    it("pages a second list on the page by its own parameter, from its title", () => {
        address.query = "people=inactive&page=2&peoplePage=2";
        const title = "People";
        renderWithIntl(
            <>
                <h2 id="people-title">{title}</h2>
                <AddressPager pagination={pagination} param="peoplePage" startsAt="people-title" />
            </>,
        );
        expect(screen.getByRole("navigation", { name: title })).toContainElement(link("Next"));
        expect(link("Previous")).toHaveAttribute("href", "/central/people?people=inactive&page=2#people-title");
        expect(link("Next")).toHaveAttribute("href", "/central/people?people=inactive&page=2&peoplePage=3#people-title");
    });

    it("keeps the focus on a link that has no page to open any more, and opens nothing", async () => {
        const table = (page: number) => <AddressDataTable columns={columns} data={rows("Ana")} pagination={{ ...pagination, page }} />;
        const { rerender } = renderWithIntl(table(2));
        const next = link("Next");
        next.focus();
        rerender(table(3));
        expect(next).toHaveFocus();
        expect(next).toHaveAttribute("aria-disabled", "true");
        await userEvent.keyboard("{Enter}");
        expect(router.push).not.toHaveBeenCalled();
        expect(link("Previous")).not.toHaveAttribute("aria-disabled");
    });

    it("leads from past the end back to the last page", () => {
        renderWithIntl(<AddressDataTable columns={columns} data={[]} pagination={{ ...pagination, page: 7 }} />);
        expect(link("Previous")).toHaveAttribute("href", "/central/people?filter=guests&sort=name%3Adesc&page=3");
        expect(link("Next")).toHaveAttribute("aria-disabled", "true");
    });

    /** The router keeps the old page until the new one was read, as Next's does. */
    let answer: () => void;
    function Shell() {
        const [reading, setReading] = useState(() => Promise.resolve("Ana"));
        const read = () => setReading(new Promise((resolve) => (answer = () => resolve("Bia"))));
        router.push.mockImplementation(read);
        router.replace.mockImplementation(read);
        return (
            <NavigationProvider>
                <Suspense>
                    <People reading={reading} />
                </Suspense>
            </NavigationProvider>
        );
    }
    function People({ reading }: { reading: Promise<string> }) {
        return <AddressDataTable columns={columns} data={rows(use(reading))} pagination={pagination} sort={sort} />;
    }

    it("is busy until the page opens", async () => {
        await act(async () => renderWithIntl(<Shell />));
        expect(busy()).toBeNull();
        await act(async () => link("Next").click());
        expect(router.push).toHaveBeenCalledWith("/central/people?filter=guests&sort=name%3Adesc&page=3");
        expect(screen.getByText("Ana")).toBeInTheDocument();
        expect(busy()).not.toBeNull();
        await act(async () => answer());
        expect(screen.getByText("Bia")).toBeInTheDocument();
        expect(busy()).toBeNull();
    });

    it("orders from the first page, in the same place of the history, and is busy meanwhile", async () => {
        await act(async () => renderWithIntl(<Shell />));
        await act(async () => button("Name").click());
        expect(router.replace).toHaveBeenCalledWith("/central/people?filter=guests&sort=name%3Adesc", { scroll: false });
        expect(busy()).not.toBeNull();
        await act(async () => answer());
        expect(busy()).toBeNull();
    });

    it("shows a whole list that the server orders, with no pages", () => {
        const names = Array.from({ length: 30 }, (_, index) => `Person ${index}`);
        renderWithIntl(<AddressDataTable columns={columns} data={rows(...names)} sort={sort} />);
        expect(screen.getAllByRole("cell", { name: /^Person/ })).toHaveLength(30);
        expect(screen.queryByRole("link")).toBeNull();
        expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
    });
});

describe("pages its owner reads", () => {
    it("asks once for the page and is busy until it was read", async () => {
        let read = () => {};
        const onPageChange = vi.fn(() => new Promise<void>((resolve) => (read = resolve)));
        renderWithIntl(<CallbackDataTable columns={columns} data={rows("Ana")} pagination={pagination} onPageChange={onPageChange} />);
        await userEvent.click(button("Next"));
        await userEvent.click(button("Next"));
        expect(onPageChange.mock.calls).toEqual([[3]]);
        expect(busy()).not.toBeNull();
        await act(async () => read());
        expect(busy()).toBeNull();
        await userEvent.click(button("Previous"));
        expect(onPageChange).toHaveBeenLastCalledWith(1);
    });
});

describe("pages of rows already here", () => {
    it("orders and turns the pages by itself", async () => {
        renderWithIntl(<ClientDataTable columns={columns} data={rows("Bia", "Ana", "Caio")} pageSize={2} />);
        await userEvent.click(button("Name"));
        expect(screen.getByRole("cell", { name: "Ana" })).toBeInTheDocument();
        expect(screen.queryByRole("cell", { name: "Caio" })).toBeNull();
        await userEvent.click(button("Next"));
        expect(screen.getByRole("cell", { name: "Caio" })).toBeInTheDocument();
        expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
        expect(router.push).not.toHaveBeenCalled();
    });
});

// Never called: `npm run typecheck` reads it, and fails where an error is missing
export function combinationsWithNoMeaning() {
    const onPageChange = async () => {};
    const list = { columns, data: rows("Ana") };
    return [
        // @ts-expect-error -- pages the owner reads, with no page to show
        <CallbackDataTable key={1} {...list} onPageChange={onPageChange} />,
        // @ts-expect-error -- pages with nobody to read them
        <CallbackDataTable key={2} {...list} pagination={pagination} />,
        // @ts-expect-error -- the pages are links
        <AddressDataTable key={3} {...list} pagination={pagination} onPageChange={onPageChange} />,
        // @ts-expect-error -- nothing comes from the address
        <AddressDataTable key={4} {...list} />,
        // @ts-expect-error -- the server chose how many rows a page has
        <AddressDataTable key={5} {...list} pagination={pagination} pageSize={10} />,
        // @ts-expect-error -- the rows are all here
        <ClientDataTable key={6} {...list} pagination={pagination} />,
        // @ts-expect-error -- and ordered here
        <ClientDataTable key={7} {...list} sort={sort} />,
    ];
}
