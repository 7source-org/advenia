"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type HeaderKey =
    "category" | "actions" | "source" | "status" | "priorityColumn" | "updated" | "delegate" | "publishing" | "when" | "change" | "by";

/** The title of a column of the Knowledge tables. */
export function KnowledgeHeader({ column }: { column: HeaderKey }) {
    const t = useTranslations("Knowledge");
    return t(column);
}

/** A moment, in the person's language and time zone. */
export function Moment({ value }: { value: string }) {
    const format = useFormatter();
    return format.dateTime(new Date(value), "tableTime");
}

/** The card around a Church's knowledge, on the administrator's screen and on the editor's. */
export function KnowledgeCard({ children }: { children: ReactNode }) {
    const t = useTranslations("Knowledge");
    return (
        <Card className="max-w-4xl">
            <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                    {t("title")}
                </CardTitle>
                <CardDescription>{t("description")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-6">{children}</CardContent>
        </Card>
    );
}
