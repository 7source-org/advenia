"use client";

import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";

/** `--background` of each theme (src/app/theme.css): a `<meta>` can't read a variable. A test keeps them equal. */
const BACKGROUND = { light: "#f3f6fd", dark: "#0e1a36" };

const never = () => () => {};

/**
 * The colour of the browser's bar on a phone: the page's background, in the system's theme or in the one chosen by hand. It
 * always writes both tags, since one that went away and came back could end up behind a stale one.
 */
export function ThemeColor() {
    const { theme } = useTheme();
    // The server does not know the choice, and the first render of the browser must match its tags to adopt them
    const hydrated = useSyncExternalStore(
        never,
        () => true,
        () => false,
    );
    const chosen = hydrated && (theme === "light" || theme === "dark") ? BACKGROUND[theme] : undefined;
    return (
        <>
            <meta name="theme-color" media="(prefers-color-scheme: light)" content={chosen ?? BACKGROUND.light} />
            <meta name="theme-color" media="(prefers-color-scheme: dark)" content={chosen ?? BACKGROUND.dark} />
        </>
    );
}
