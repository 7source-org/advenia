"use client";

import "./globals.css";

// Last resort: an error in the root layout itself. It replaces the whole <html>, so there are no
// providers here (no translations) — the text stays in English on purpose.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    return (
        <html lang="en">
            <body className="flex min-h-svh flex-col items-center justify-center gap-4 p-6 text-center font-sans">
                <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
                <p className="text-muted-foreground">The application hit an unexpected error.</p>
                {error.digest && <p className="text-xs text-muted-foreground">Code: {error.digest}</p>}
                <button type="button" onClick={reset} className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground">
                    Try again
                </button>
            </body>
        </html>
    );
}
