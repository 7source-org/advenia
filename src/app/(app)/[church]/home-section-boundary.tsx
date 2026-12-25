"use client";

import { catchError, type ErrorInfo } from "next/error";
import { useTranslations } from "next-intl";
import { useRef, useTransition } from "react";
import { LoadFailed } from "@/components/empty-state";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { focusableTitle } from "@/lib/focus-section-title";

type SectionTitle = {
    title: string;
    /** The id of the section's own title, which this one has while the section could not be read */
    titleId: string;
};

function FailedSection({ title, titleId, retry }: SectionTitle & Pick<ErrorInfo, "retry">) {
    const t = useTranslations("ChurchHome");
    const [retrying, startRetry] = useTransition();
    const region = useRef<HTMLElement>(null);
    // "Try again" goes away with this: the title of the section that takes its place gets the focus
    useFocusWhenGone(region, () => focusableTitle(document.getElementById(titleId)));

    return (
        <section ref={region} aria-labelledby={titleId} className="space-y-3">
            <h2 id={titleId} className="type-heading">
                {title}
            </h2>
            <LoadFailed
                className="rounded-2xl border bg-card"
                failure={{ error: t("sectionFailed") }}
                retrying={retrying}
                onRetry={() => startRetry(() => retry())}
            />
        </section>
    );
}

/** Keeps the failure of one part of Home in its place: the others stay, and "Try again" reads the page from the server again. */
export const HomeSectionBoundary = catchError(({ title, titleId }: SectionTitle, { retry }: ErrorInfo) => (
    <FailedSection title={title} titleId={titleId} retry={retry} />
));
