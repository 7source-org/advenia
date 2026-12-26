"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { RichTextContent } from "@/components/privacy-notice-view";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PrivacyNoticeVersion } from "@/features/privacy/schemas";
import { type Locale, localeNames, locales } from "@/i18n/config";
import type { Paginated } from "@/lib/api/pagination";

/** Serializable row: the date travels as an ISO string */
type VersionRow = Omit<PrivacyNoticeVersion, "publishedAt"> & { publishedAt: string };

type NoticeVersionsProps = {
    data: VersionRow[];
    pagination: Paginated<VersionRow>["pagination"];
    defaultLanguage: Locale;
};

function Header({ column }: { column: "number" | "publishedAt" | "publishedBy" | "summary" | "actions" }) {
    const t = useTranslations("PrivacyNotice");
    const keys = {
        number: "versionColumn",
        publishedAt: "publishedAtColumn",
        publishedBy: "publishedByColumn",
        summary: "summaryColumn",
        actions: "actionsColumn",
    } as const;
    return t(keys[column]);
}

function PublishedAt({ value }: { value: string }) {
    const format = useFormatter();
    return format.dateTime(new Date(value), "tableTime");
}

function Publisher({ version }: { version: VersionRow }) {
    const t = useTranslations("PrivacyNotice");
    return version.publishedBy?.name ?? t("publisherGone");
}

function ReadButton({ version, onRead }: { version: VersionRow; onRead: (version: VersionRow) => void }) {
    const t = useTranslations("PrivacyNotice");
    return (
        <Button variant="outline" size="sm" onClick={() => onRead(version)}>
            {t("readVersion", { version: version.number })}
        </Button>
    );
}

const columnsFor = (read: (version: VersionRow) => void): DataTableColumn<VersionRow>[] => [
    { accessorKey: "number", header: () => <Header column="number" /> },
    {
        accessorKey: "publishedAt",
        header: () => <Header column="publishedAt" />,
        cell: ({ row }) => <PublishedAt value={row.original.publishedAt} />,
    },
    { id: "publishedBy", header: () => <Header column="publishedBy" />, cell: ({ row }) => <Publisher version={row.original} /> },
    { accessorKey: "summary", header: () => <Header column="summary" />, cell: ({ row }) => row.original.summary ?? "—" },
    {
        id: "actions",
        header: () => <Header column="actions" />,
        cell: ({ row }) => <ReadButton version={row.original} onRead={read} />,
    },
];

/** Every published version, newest first: what each person consented to stays provable. */
export function NoticeVersions({ data, pagination, defaultLanguage }: NoticeVersionsProps) {
    const t = useTranslations("PrivacyNotice");
    const [open, setOpen] = useState<VersionRow | null>(null);

    const columns = useMemo(() => columnsFor(setOpen), []);

    return (
        <Card className="max-w-3xl">
            <CardHeader>
                <CardTitle>{t("versionsTitle")}</CardTitle>
                <CardDescription>{t("versionsDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
                <AddressDataTable columns={columns} data={data} emptyMessage={t("notPublished")} pagination={pagination} />
            </CardContent>
            <Dialog open={open !== null} onOpenChange={(value) => !value && setOpen(null)}>
                {open && <VersionDialog version={open} defaultLanguage={defaultLanguage} />}
            </Dialog>
        </Card>
    );
}

function VersionDialog({ version, defaultLanguage }: { version: VersionRow; defaultLanguage: Locale }) {
    const t = useTranslations("PrivacyNotice");
    const languages = locales.filter((locale) => version.texts[locale]);
    const [language, setLanguage] = useState<Locale>(version.texts[defaultLanguage] ? defaultLanguage : (languages[0] ?? defaultLanguage));
    return (
        <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
                <DialogTitle>{t("versionTitle", { version: version.number })}</DialogTitle>
                <DialogDescription>
                    <PublishedAt value={version.publishedAt} />
                </DialogDescription>
            </DialogHeader>
            {languages.length > 1 ? (
                <Tabs value={language} onValueChange={(value) => setLanguage(value as Locale)} className="gap-4">
                    <TabsList aria-label={t("languages")}>
                        {languages.map((locale) => (
                            <TabsTrigger key={locale} value={locale} lang={locale}>
                                {localeNames[locale]}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                    {languages.map((locale) => (
                        <TabsContent key={locale} value={locale}>
                            <RichTextContent lang={locale} html={version.texts[locale] ?? ""} />
                        </TabsContent>
                    ))}
                </Tabs>
            ) : (
                <RichTextContent lang={language} html={version.texts[language] ?? ""} />
            )}
        </DialogContent>
    );
}
