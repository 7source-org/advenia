"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { askSlide } from "@/components/slide";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CurrentMonthLink } from "./current-month-link";

function addMonths(month: string, count: number): string {
    const [year, number] = month.split("-").map(Number);
    const total = year! * 12 + (number! - 1) + count;
    const nextYear = Math.floor(total / 12);
    const nextMonth = (total % 12) + 1;
    return `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}`;
}

const yearOf = (month: string) => Number(month.split("-")[0]);

/** The month `MonthNavigation` has already shown in its heading while the server loads it, so sibling filters keep it. */
let requestedMonth: string | null = null;
export const pendingMonth = () => requestedMonth;

type MonthNavigationProps = {
    /** The month on screen ("YYYY-MM") */
    month: string;
    /** The Church's month today */
    currentMonth: string;
    /** The id of the month's title, which names what is below it */
    titleId: string;
    /** The page's path without query parameters (e.g. "/central/schedules") */
    baseHref: string;
    /** Extra query parameters to keep when changing month (e.g. `{ ministryId }`) */
    params?: Record<string, string>;
};

/**
 * The month of Services or Schedules, the ways to the ones beside it and, from any other, the way back to the current one.
 * Quick presses add up from the month already asked for, and the title shows that month at once, dimmed while it loads.
 */
export function MonthNavigation({ month, currentMonth, titleId, baseHref, params }: MonthNavigationProps) {
    const t = useTranslations("Services");
    const format = useFormatter();
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    const [goal, setGoal] = useState(month);
    // The month on its way, until it arrives or the browser's Back takes over
    const target = useRef<string | null>(null);

    useEffect(() => {
        if (target.current === month) {
            target.current = null;
            requestedMonth = null;
        } else if (target.current) askSlide(); // More presses on their way
    }, [month, pending]);

    useEffect(() => {
        const forget = () => {
            target.current = null;
            requestedMonth = null;
        };
        window.addEventListener("popstate", forget);
        return () => {
            window.removeEventListener("popstate", forget);
            requestedMonth = null;
        };
    }, []);

    const hrefFor = (value: string) => {
        const search = new URLSearchParams({ month: value, ...params });
        return `${baseHref}?${search}`;
    };

    const goTo = (to: string) => {
        const year = yearOf(to);
        if (year < 1 || year > 9999) return;
        target.current = to;
        requestedMonth = to;
        setGoal(to);
        askSlide();
        startTransition(() => router.push(hrefFor(to)));
    };

    const press = (count: number) => goTo(addMonths(target.current ?? month, count));

    // While the browser captures the page for a view transition, a press lands on <html> instead of the arrow under it
    const nav = useRef<HTMLDivElement>(null);
    const latestPress = useRef(press);
    useLayoutEffect(() => {
        latestPress.current = press;
    });
    useEffect(() => {
        const listener = (event: MouseEvent) => {
            if (event.target !== document.documentElement) return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
            for (const arrow of nav.current?.querySelectorAll<HTMLElement>("[data-month-step]") ?? []) {
                const box = arrow.getBoundingClientRect();
                const inside =
                    event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
                if (inside) latestPress.current(Number(arrow.dataset.monthStep));
            }
        };
        window.addEventListener("click", listener);
        return () => window.removeEventListener("click", listener);
    }, []);

    const previous = addMonths(month, -1);
    const next = addMonths(month, 1);
    const arrowClass = buttonVariants({ variant: "outline", size: "icon" });
    const title = pending ? goal : month;

    const arrow = (step: -1 | 1, to: string, label: string, icon: ReactNode) => (
        <Link
            href={hrefFor(to)}
            prefetch={false}
            data-month-step={step}
            aria-label={label}
            className={arrowClass}
            onNavigate={(event) => {
                event.preventDefault();
                press(step);
            }}>
            {icon}
        </Link>
    );

    return (
        <div ref={nav} className="flex flex-wrap items-center gap-2">
            {yearOf(previous) > 0 && arrow(-1, previous, t("previousMonth"), <ChevronLeftIcon />)}
            {yearOf(next) <= 9999 && arrow(1, next, t("nextMonth"), <ChevronRightIcon />)}
            <h2
                id={titleId}
                tabIndex={-1}
                className={cn("px-1 text-lg font-semibold transition-opacity", pending && "opacity-60 delay-150")}>
                {format.dateTime(new Date(`${title}-01T00:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" })}
            </h2>
            {month !== currentMonth && (
                <CurrentMonthLink href={hrefFor(currentMonth)} titleId={titleId} onSelect={() => goTo(currentMonth)} />
            )}
        </div>
    );
}
