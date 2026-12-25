"use client";

import { useTheme } from "next-themes";
import { OnDemand } from "@/components/on-demand";
import { loadScalar } from "./load-scalar";
import "@scalar/api-reference-react/style.css";

/** The reference of the OpenAPI document in `url`, in English as the API is. `loading`: shown until Scalar arrives. */
export function ApiReference({ url, loading }: { url: string; loading: string }) {
    const { resolvedTheme } = useTheme();

    return (
        <OnDemand
            load={loadScalar}
            fallback={
                <p role="status" className="p-6 text-center text-muted-foreground">
                    {loading}
                </p>
            }>
            {({ ApiReferenceReact }) => (
                <div lang="en">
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
                </div>
            )}
        </OnDemand>
    );
}
