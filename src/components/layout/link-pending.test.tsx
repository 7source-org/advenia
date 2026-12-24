import { act, screen } from "@testing-library/react";
import { Suspense, use, useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { LinkPendingIcon, NavigationLink, NavigationProvider, NavigationStatus } from "./link-pending";

const push = vi.fn<(href: string) => void>();
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ push }) }));

// Outside the build `next/link` is the Pages Router's, which needs its router. The browser specs use the real one
vi.mock("next/link", () => ({
    default: ({ onNavigate, ...props }: React.ComponentProps<"a"> & { onNavigate: (event: { preventDefault: () => void }) => void }) => (
        <a
            {...props}
            onClick={(event) => {
                event.preventDefault();
                onNavigate({ preventDefault: () => undefined });
            }}
        />
    ),
}));

const status = "Loading page…";
const names = { people: "People", swaps: "Swaps" };
let answer: () => void;

function Page({ reading }: { reading: Promise<string> }) {
    return <h1>{use(reading)}</h1>;
}

/** The shell with a menu; the router keeps the old page until the new one was read, as Next's does. */
function Shell({ closes = false }: { closes?: boolean }) {
    const [open, setOpen] = useState(true);
    const [reading, setReading] = useState(() => Promise.resolve("/"));
    push.mockImplementation((href) => setReading(new Promise((resolve) => (answer = () => resolve(href)))));
    const close = () => closes && setOpen(false);
    return (
        <NavigationProvider>
            <NavigationStatus />
            {open && (
                <>
                    <NavigationLink href="/people" onNavigate={close}>
                        <LinkPendingIcon>
                            <svg data-testid="people icon" />
                        </LinkPendingIcon>
                        {names.people}
                    </NavigationLink>
                    <NavigationLink href="/swaps">
                        <LinkPendingIcon>
                            <svg data-testid="swaps icon" />
                        </LinkPendingIcon>
                        {names.swaps}
                    </NavigationLink>
                </>
            )}
            <Suspense>
                <Page reading={reading} />
            </Suspense>
        </NavigationProvider>
    );
}

// In an `act` of its own: the page that the click starts to read waits on a promise
const choose = (name: string) => act(async () => screen.getByRole("link", { name }).click());

beforeEach(() => push.mockReset());

it("the clicked link shows a spinner and the shell says so until its page opens", async () => {
    await act(async () => renderWithIntl(<Shell />));
    expect(screen.queryByText(status)).toBeNull();

    await choose("People");
    expect(screen.queryByTestId("people icon")).toBeNull();
    expect(screen.getByTestId("swaps icon")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "People" })).toBeInTheDocument();
    expect(screen.getByText(status).closest("[aria-live=polite]")).toBeInTheDocument();

    await act(async () => answer());
    expect(screen.getByRole("heading", { name: "/people" })).toBeInTheDocument();
    expect(screen.getByTestId("people icon")).toBeInTheDocument();
    expect(screen.queryByText(status)).toBeNull();
});

it("goes on saying it when the menu closes with the click", async () => {
    await act(async () => renderWithIntl(<Shell closes />));
    await choose("People");
    expect(screen.queryByRole("link", { name: "People" })).toBeNull();
    expect(screen.getByText(status)).toBeInTheDocument();

    await act(async () => answer());
    expect(screen.getByRole("heading", { name: "/people" })).toBeInTheDocument();
    expect(screen.queryByText(status)).toBeNull();
});

it("a second choice takes the place of the first", async () => {
    await act(async () => renderWithIntl(<Shell />));
    await choose("People");
    await choose("Swaps");
    expect(screen.getByTestId("people icon")).toBeInTheDocument();
    expect(screen.queryByTestId("swaps icon")).toBeNull();
    await act(async () => answer());
    expect(screen.getByRole("heading", { name: "/swaps" })).toBeInTheDocument();
    expect(screen.queryByText(status)).toBeNull();
});
