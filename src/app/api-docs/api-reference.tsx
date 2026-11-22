"use client";

import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import "@scalar/api-reference-react/style.css";

// Scalar (a Vue app behind a React wrapper) touches `window` on load — browser only
const ApiReferenceReact = dynamic(() => import("@scalar/api-reference-react").then((mod) => mod.ApiReferenceReact), {
    ssr: false,
});

export function ApiReference({ url }: { url: string }) {
    const { resolvedTheme } = useTheme();

    return (
        <ApiReferenceReact
            configuration={{
                url,
                // Follows the app theme (toggle in the app shell) instead of Scalar's own toggle
                forceDarkModeState: resolvedTheme === "dark" ? "dark" : "light",
                hideDarkModeToggle: true,
                // The browser only talks to this app (src/lib/security/csp.ts): no fonts CDN, telemetry or AI agent
                withDefaultFonts: false,
                customCss: ":root { --scalar-font: var(--font-sans), sans-serif; }",
                telemetry: false,
                agent: { disabled: true },
                mcp: { disabled: true },
                showDeveloperTools: "never",
            }}
        />
    );
}
