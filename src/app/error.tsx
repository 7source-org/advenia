"use client";

import { PageError, type PageErrorProps } from "@/components/page-error";

/** An error outside the app's shell, or in the shell itself. */
export default function ErrorPage(props: PageErrorProps) {
    return <PageError {...props} className="min-h-[60svh] p-6" />;
}
