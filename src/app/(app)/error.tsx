"use client";

import { PageError, type PageErrorProps } from "@/components/page-error";

/** An error in a page of the app: the menu and the header stay. */
export default function AppErrorPage(props: PageErrorProps) {
    return <PageError {...props} className="flex-1" />;
}
