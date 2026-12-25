import { act, renderHook } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { ThemeProvider, useTheme } from "next-themes";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThemeColor } from "./theme-color";

beforeEach(() => {
    vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addListener: () => {}, removeListener: () => {} }));
});
afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
});

/** `--background` of each theme, as the stylesheet has it */
const [light, dark] = [...readFileSync("src/app/theme.css", "utf8").matchAll(/--background: (#\w+);/g)].map(([, color]) => color);

const tags = () =>
    [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((tag) => ({
        media: tag.getAttribute("media"),
        content: tag.content,
    }));

const followsSystem = [
    { media: "(prefers-color-scheme: light)", content: light },
    { media: "(prefers-color-scheme: dark)", content: dark },
];

const show = () =>
    renderHook(() => useTheme(), {
        wrapper: ({ children }) => (
            <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
                <ThemeColor />
                {children}
            </ThemeProvider>
        ),
    });

it("the page arrives with the background of each theme, for the system's choice", () => {
    const html = renderToString(<ThemeColor />);
    for (const { media, content } of followsSystem) expect(html).toContain(`media="${media}" content="${content}"`);
});

it("a theme chosen by hand wins over the system's, and the system's comes back", () => {
    const { result } = show();
    const choose = (theme: string) => act(() => result.current.setTheme(theme));
    expect(tags()).toEqual(followsSystem);
    choose("dark");
    expect(tags().map(({ content }) => content)).toEqual([dark, dark]);
    choose("light");
    expect(tags().map(({ content }) => content)).toEqual([light, light]);
    choose("system");
    expect(tags()).toEqual(followsSystem);
});

it("a theme chosen on an earlier visit is there from the start", () => {
    localStorage.setItem("theme", "dark");
    show();
    expect(tags().map(({ content }) => content)).toEqual([dark, dark]);
});
