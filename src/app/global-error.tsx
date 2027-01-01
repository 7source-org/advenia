"use client";

import "./globals.css";

// Last resort: an error in the root layout itself. It replaces the whole <html>, so there are no
// providers here (no translations) — the text stays in English on purpose.
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
    return (
        <html lang="en">
            <title>Something went wrong</title>
            <body className="flex min-h-svh flex-col items-center justify-center gap-4 p-6 text-center font-sans">
                <h1 className="type-title">Something went wrong</h1>
                <p className="text-muted-foreground">The application hit an unexpected error.</p>
                {error.digest && (
                    <p className="text-sm text-muted-foreground">
                        Code: <span translate="no">{error.digest}</span>
                    </p>
                )}
                <button type="button" onClick={() => retry()} className="rounded-lg bg-primary px-4 py-2 text-base text-primary-foreground">
                    Try again
                </button>
            </body>
        </html>
    );
}
