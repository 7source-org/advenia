"use client";

import * as React from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { FileDownload } from "@/components/file-download";
import type { Block } from "@/features/assistant/schemas";

// The rich results of a reply (built by Advenia from its tools, already in the Person's language): tables, lists, a
// month calendar, a bar chart, authorized downloads and the sources an answer cites.

/** Told when the Person follows a link of a reply to a page of Advenia: where the chat covers that page, it closes. */
export const FollowedLink = React.createContext<(() => void) | undefined>(undefined);

const heading = "text-xs font-semibold text-muted-foreground";

function Table({ block }: { block: Extract<Block, { type: "table" }> }) {
    const t = useTranslations("AssistantChat");
    if (!block.rows.length)
        return (
            <section className="flex flex-col gap-1">
                <h3 className={heading}>{block.title}</h3>
                <p className="text-xs text-muted-foreground">{t("noRows")}</p>
            </section>
        );
    return (
        // A wide table scrolls inside the bubble, reachable by keyboard.
        <section className="max-w-full overflow-x-auto" tabIndex={0} aria-label={block.title}>
            <table className="w-full border-collapse text-xs">
                <caption className={`${heading} pb-1 text-left`}>{block.title}</caption>
                <thead>
                    <tr className="border-b">
                        {block.columns.map((column) => (
                            <th key={column} scope="col" className="px-2 py-1 text-left font-medium">
                                {column}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {block.rows.map((row, index) => (
                        <tr key={index} className="border-b last:border-0">
                            {row.map((cell, column) => (
                                <td key={column} className="px-2 py-1 align-top">
                                    {cell}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </section>
    );
}

function List({ block }: { block: Extract<Block, { type: "list" }> }) {
    const followed = React.use(FollowedLink);
    return (
        <section className="flex flex-col gap-1">
            <h3 className={heading}>{block.title}</h3>
            <ul className="flex flex-col gap-0.5 text-xs">
                {block.items.map((item, index) => (
                    <li key={index}>
                        {item.href ? (
                            <Link
                                href={item.href}
                                prefetch={false}
                                onNavigate={followed}
                                className="font-medium underline underline-offset-2">
                                {item.label}
                            </Link>
                        ) : (
                            <span className="font-medium">{item.label}</span>
                        )}
                        {item.detail && (
                            <span className="text-muted-foreground">
                                {" · "}
                                {item.detail}
                            </span>
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
}

/** A month grid, weeks from Sunday: each day lists its events. */
function Calendar({ block }: { block: Extract<Block, { type: "calendar" }> }) {
    const format = useFormatter();
    const t = useTranslations("AssistantChat");
    const followed = React.use(FollowedLink);
    const [year, month] = block.month.split("-").map(Number) as [number, number];
    const first = new Date(Date.UTC(year, month - 1, 1));
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const cells = [...Array.from({ length: first.getUTCDay() }, () => null), ...Array.from({ length: days }, (_, i) => i + 1)];
    const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, i) => cells.slice(i * 7, i * 7 + 7));
    const dateOf = (day: number) => `${block.month}-${String(day).padStart(2, "0")}`;
    const weekdays = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2023, 0, 1 + i)));
    const later = block.events.filter((event) => !event.date.startsWith(block.month));
    return (
        <section className="flex flex-col gap-1">
            <table className="w-full table-fixed border-collapse text-xs">
                <caption className={`${heading} pb-1 text-left`}>
                    {block.title}
                    {" · "}
                    {format.dateTime(first, { month: "long", year: "numeric", timeZone: "UTC" })}
                </caption>
                <thead>
                    <tr>
                        {weekdays.map((weekday) => (
                            <th key={+weekday} scope="col" className="py-0.5 font-medium text-muted-foreground">
                                <abbr title={format.dateTime(weekday, { weekday: "long", timeZone: "UTC" })}>
                                    {format.dateTime(weekday, { weekday: "narrow", timeZone: "UTC" })}
                                </abbr>
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {weeks.map((week, index) => (
                        <tr key={index}>
                            {week.map((day, column) => {
                                const events = day ? block.events.filter((event) => event.date === dateOf(day)) : [];
                                return (
                                    <td key={column} className="h-9 border align-top">
                                        {day && (
                                            <div className={events.length ? "rounded-sm bg-accent text-accent-foreground" : ""}>
                                                <span className="block px-0.5">{day}</span>
                                                {events.length > 0 && (
                                                    <span className="sr-only">{t("calendarDay", { count: events.length })}</span>
                                                )}
                                            </div>
                                        )}
                                    </td>
                                );
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
            <ul className="flex flex-col gap-0.5 text-xs">
                {[...block.events.filter((event) => event.date.startsWith(block.month)), ...later].map((event, index) => (
                    <li key={index}>
                        <time dateTime={event.date} className="font-medium">
                            {format.dateTime(new Date(`${event.date}T12:00:00Z`), "table", {
                                weekday: "short",
                                // The heading states the year of its own month only
                                ...(event.date.startsWith(block.month) && { year: undefined }),
                                timeZone: "UTC",
                            })}
                            {event.time && ` · ${event.time}`}
                        </time>
                        {" · "}
                        {event.href ? (
                            <Link href={event.href} prefetch={false} onNavigate={followed} className="underline underline-offset-2">
                                {event.label}
                            </Link>
                        ) : (
                            event.label
                        )}
                        {event.detail && (
                            <span className="text-muted-foreground">
                                {" · "}
                                {event.detail}
                            </span>
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
}

/** Horizontal bars, each with its label and value written out. */
function Chart({ block }: { block: Extract<Block, { type: "chart" }> }) {
    const t = useTranslations("AssistantChat");
    const format = useFormatter();
    const max = Math.max(1, ...block.bars.map((bar) => bar.value));
    return (
        <section className="flex flex-col gap-1">
            <h3 className={heading}>
                {block.title}
                {block.unit && ` · ${block.unit}`}
            </h3>
            <ul className="flex flex-col gap-1 text-xs">
                {block.bars.map((bar, index) => (
                    <li key={index} className="grid grid-cols-[minmax(0,8rem)_1fr_auto] items-center gap-2">
                        <span className="truncate">{bar.label}</span>
                        <span aria-hidden="true" className="h-2 rounded-full bg-muted">
                            <span className="block h-2 rounded-full bg-primary" style={{ width: `${(bar.value / max) * 100}%` }} />
                        </span>
                        <span className="tabular-nums">
                            <span className="sr-only">{t("chartValue", { label: bar.label, value: format.number(bar.value) })}</span>
                            <span aria-hidden="true">{format.number(bar.value)}</span>
                        </span>
                    </li>
                ))}
            </ul>
        </section>
    );
}

function Downloads({ block }: { block: Extract<Block, { type: "download" }> }) {
    const t = useTranslations("AssistantChat");
    const reports = useTranslations("Reports.download");
    return (
        <section className="flex flex-col gap-1">
            <h3 className={heading}>{block.title}</h3>
            <div className="flex flex-wrap gap-1.5">
                {block.files.map((file) => (
                    <FileDownload
                        key={file.format}
                        path={file.href}
                        format={file.format}
                        fallbackName={`${block.title}.${file.format}`}
                        texts={{
                            label: t("blockDownload", { format: file.label }),
                            failed: reports("failed"),
                            tooMany: reports("tooMany"),
                        }}
                    />
                ))}
            </div>
        </section>
    );
}

/** The sources an answer cites: a link only for a public page (an official guide), never for a file or typed entry. */
function Sources({ block }: { block: Extract<Block, { type: "sources" }> }) {
    const t = useTranslations("AssistantChat");
    return (
        <section className="flex flex-col gap-1">
            <h3 className={heading}>{block.title}</h3>
            {block.notice && <p className="rounded-sm border border-dashed px-2 py-1 text-xs">{block.notice}</p>}
            <ul className="flex flex-col gap-0.5 text-xs">
                {block.items.map((item, index) => (
                    <li key={index}>
                        {item.url ? (
                            <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-medium underline underline-offset-2">
                                {item.label}
                                <span className="sr-only">{t("opensInNewTab")}</span>
                            </a>
                        ) : (
                            <span className="font-medium">{item.label}</span>
                        )}
                        {item.detail && (
                            <span className="text-muted-foreground">
                                {" · "}
                                {item.detail}
                            </span>
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
}

export function AssistantBlocks({
    blocks,
    confirmation,
}: {
    blocks: Block[];
    /** How an action awaiting approval shows (its card, with the chat's current state of it) */
    confirmation?: (block: Extract<Block, { type: "confirmation" }>) => React.ReactNode;
}) {
    if (!blocks.length) return null;
    return (
        <div className="mt-2 flex w-full flex-col gap-3">
            {blocks.map((block, index) => {
                switch (block.type) {
                    case "table":
                        return <Table key={index} block={block} />;
                    case "list":
                        return <List key={index} block={block} />;
                    case "calendar":
                        return <Calendar key={index} block={block} />;
                    case "chart":
                        return <Chart key={index} block={block} />;
                    case "download":
                        return <Downloads key={index} block={block} />;
                    case "sources":
                        return <Sources key={index} block={block} />;
                    case "confirmation":
                        return (
                            <React.Fragment key={index}>{confirmation?.(block) ?? <p className={heading}>{block.title}</p>}</React.Fragment>
                        );
                }
            })}
        </div>
    );
}
