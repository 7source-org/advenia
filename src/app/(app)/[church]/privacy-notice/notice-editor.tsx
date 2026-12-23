"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { RichTextEditor } from "@/components/rich-text-editor";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { NOTICE_SUMMARY_MAX_LENGTH, type NoticeTexts } from "@/features/privacy/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { type Locale, localeNames, locales } from "@/i18n/config";
import { pullNoticeReadyTextAction, publishNoticeAction, saveNoticeDraftAction } from "./actions";

type NoticeEditorProps = {
    churchId: string;
    defaultLanguage: Locale;
    texts: NoticeTexts;
    /** The draft's updatedAt (ISO) when the page loaded */
    version: string;
    /** The number publishing gives (1: the first) */
    nextVersion: number;
    hasContact: boolean;
    newerReadyTextAvailable: boolean;
    /** Where the Data protection contact is set */
    settingsHref: string;
};

/**
 * The Privacy notice's draft, per language (the default one required, translations optional), saved and published
 * here. Publishing saves what is unsaved first.
 */
export function NoticeEditor({
    churchId,
    defaultLanguage,
    texts: initialTexts,
    version: initialVersion,
    nextVersion,
    hasContact,
    newerReadyTextAvailable,
    settingsHref,
}: NoticeEditorProps) {
    const t = useTranslations("PrivacyNotice");
    const tCommon = useTranslations("Common");
    const call = useServerAction();
    const router = useRouter();
    const labelId = useId();
    const summaryId = useId();
    const [language, setLanguage] = useState<Locale>(defaultLanguage);
    const [texts, setTexts] = useState<NoticeTexts>(initialTexts);
    const [saved, setSaved] = useState<NoticeTexts>(initialTexts);
    const [version, setVersion] = useState(initialVersion);
    const [confirmPull, setConfirmPull] = useState(false);
    const [readyTextPulls, setReadyTextPulls] = useState(0);
    const [publishing, setPublishing] = useState(false);
    // The number the dialog was opened for: the page refreshes to the next one while it fades out
    const [publishingVersion, setPublishingVersion] = useState(nextVersion);
    const [summary, setSummary] = useState("");
    const [pending, startTransition] = useTransition();
    // The default language first, then the translations
    const languages = [defaultLanguage, ...locales.filter((locale) => locale !== defaultLanguage)];
    const changed = locales.filter((locale) => (texts[locale] ?? "") !== (saved[locale] ?? ""));
    const blockedByContact = nextVersion === 1 && !hasContact;

    /** Saves the languages changed; false when it failed (the error is already shown). */
    async function save(): Promise<boolean> {
        if (changed.length === 0) return true;
        const result = await call(
            saveNoticeDraftAction,
            churchId,
            { texts: Object.fromEntries(changed.map((locale) => [locale, texts[locale] ?? ""])) },
            version,
        );
        if (!result.ok) {
            toastFailure(result);
            return false;
        }
        setSaved(texts);
        setVersion(result.data.version);
        return true;
    }

    function onSave() {
        startTransition(async () => {
            if (await save()) {
                toast.success(t("draftSaved"));
                router.refresh();
            }
        });
    }

    function onPublish() {
        startTransition(async () => {
            if (!(await save())) return;
            const result = await call(publishNoticeAction, churchId, { summary: summary.trim() || null });
            if (!result.ok) {
                toastFailure(result);
                return;
            }
            toast.success(t("published", { version: result.data.number }));
            setPublishing(false);
            setSummary("");
            router.refresh();
        });
    }

    return (
        <Card id="draft" className="max-w-3xl">
            <CardHeader>
                <CardTitle id={labelId}>{t("draftTitle")}</CardTitle>
                <CardDescription>{t("draftDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                {newerReadyTextAvailable && <p role="status">{t("newReadyText")}</p>}
                <Button variant="outline" disabled={pending || changed.length > 0} onClick={() => setConfirmPull(true)}>
                    {t("pullReadyText")}
                </Button>
                <ConfirmDialog
                    open={confirmPull}
                    onOpenChange={setConfirmPull}
                    title={t("pullReadyTextTitle")}
                    description={t("pullReadyTextConfirm")}
                    confirmLabel={t("pullReadyText")}
                    destructive
                    onConfirm={async () => {
                        const result = await call(pullNoticeReadyTextAction, churchId, version);
                        if (result.ok) {
                            setTexts(result.data.texts);
                            setSaved(result.data.texts);
                            setVersion(result.data.version);
                            setReadyTextPulls((count) => count + 1);
                            toast.success(t("readyTextPulled"));
                            router.refresh();
                        }
                        return result;
                    }}
                />
                <p className="text-sm text-muted-foreground">{changed.length ? t("saveBeforePull") : t("pullReadyTextHint")}</p>
                <Tabs value={language} onValueChange={(value) => setLanguage(value as Locale)}>
                    <TabsList aria-label={t("languages")}>
                        {languages.map((locale) => (
                            <TabsTrigger key={locale} value={locale}>
                                {locale === defaultLanguage
                                    ? t("defaultLanguageTab", { language: localeNames[locale] })
                                    : texts[locale]
                                      ? localeNames[locale]
                                      : t("emptyLanguageTab", { language: localeNames[locale] })}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </Tabs>
                <p className="text-muted-foreground text-sm">
                    {language === defaultLanguage
                        ? t("defaultLanguageHint")
                        : t("translationHint", { language: localeNames[defaultLanguage] })}
                </p>
                <RichTextEditor
                    key={`${language}:${readyTextPulls}`}
                    value={texts[language] ?? ""}
                    onChange={(html) => setTexts((current) => ({ ...current, [language]: html }))}
                    labelledBy={labelId}
                    disabled={pending}
                />
                {blockedByContact && (
                    <p className="text-sm" role="note">
                        {t("contactRequired")}{" "}
                        <Link href={settingsHref} prefetch={false} className="font-medium underline underline-offset-2">
                            {t("contactRequiredLink")}
                        </Link>
                    </p>
                )}
            </CardContent>
            <CardFooter className="flex flex-wrap justify-end gap-2">
                <Button variant="outline" onClick={onSave} disabled={pending || changed.length === 0}>
                    {t("saveDraft")}
                </Button>
                <Button
                    onClick={() => {
                        setPublishingVersion(nextVersion);
                        setPublishing(true);
                    }}
                    disabled={pending || blockedByContact || !texts[defaultLanguage]}>
                    {t("publish", { version: nextVersion })}
                </Button>
            </CardFooter>
            <Dialog open={publishing} onOpenChange={(open) => !pending && setPublishing(open)}>
                <DialogContent className="sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{t("publishTitle", { version: publishingVersion })}</DialogTitle>
                        <DialogDescription>{t("publishDescription")}</DialogDescription>
                    </DialogHeader>
                    {publishingVersion === 1 ? (
                        <p className="text-sm font-medium">{t("answersForText")}</p>
                    ) : (
                        <Field>
                            <FieldLabel htmlFor={summaryId}>{t("summary")}</FieldLabel>
                            <Textarea
                                id={summaryId}
                                value={summary}
                                required
                                maxLength={NOTICE_SUMMARY_MAX_LENGTH}
                                onChange={(event) => setSummary(event.target.value)}
                                rows={2}
                            />
                            <FieldDescription>{t("summaryHint")}</FieldDescription>
                        </Field>
                    )}
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setPublishing(false)} disabled={pending}>
                            {tCommon("cancel")}
                        </Button>
                        <PendingButton
                            onClick={onPublish}
                            pending={pending}
                            pendingLabel={t("publishing")}
                            disabled={publishingVersion > 1 && !summary.trim()}>
                            {t("publish", { version: publishingVersion })}
                        </PendingButton>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </Card>
    );
}
