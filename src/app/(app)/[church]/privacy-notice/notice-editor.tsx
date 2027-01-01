"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { OnDemand } from "@/components/on-demand";
import type { RichTextEditorHandle } from "@/components/rich-text-editor";
import { RichTextEditorSkeleton } from "@/components/rich-text-editor-skeleton";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { NOTICE_SUMMARY_MAX_LENGTH } from "@/features/privacy/constants";
import type { NoticeTexts } from "@/features/privacy/schemas";
import type { Refusal } from "@/hooks/use-confirm";
import { usePageRecord } from "@/hooks/use-page-record";
import { useServerAction } from "@/hooks/use-server-action";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { type Locale, localeNames, locales } from "@/i18n/config";
import { pullNoticeReadyTextAction, publishNoticeAction, saveNoticeDraftAction } from "./actions";

const loadEditor = () => import("@/components/rich-text-editor");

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

type NoticeForm = Record<Locale, string>;

/** Every language, the ones without a text blank. */
const everyLanguage = (texts: NoticeTexts) => Object.fromEntries(locales.map((locale) => [locale, texts[locale] ?? ""])) as NoticeForm;

/** The texts typed and kept, with one refusal for all: React Hook Form would add 16 KB to this page. */
function useNoticeForm(initial: NoticeForm) {
    const [texts, setTexts] = useState(initial);
    const [saved, setSaved] = useState(initial);
    const [failure, setFailure] = useState<Refusal>();
    /** The texts as last typed, before they are rendered */
    const latest = useRef(texts);

    function show(next: NoticeForm) {
        latest.current = next;
        setTexts(next);
    }
    const write = (language: Locale, html: string) => show({ ...latest.current, [language]: html });

    return {
        texts,
        saved,
        failure,
        setFailure,
        write,
        /** For `usePageRecord` */
        form: {
            getValues: () => latest.current,
            reset(next: NoticeForm, { keepErrors }: { keepErrors: boolean }) {
                show(next);
                setSaved(next);
                if (!keepErrors) setFailure(undefined);
            },
            setValue: write,
        },
    };
}

/**
 * The Privacy notice's draft, per language (the default one required, translations optional), saved and published
 * here. Publishing saves what is unsaved first.
 */
export function NoticeEditor({
    churchId,
    defaultLanguage,
    texts: draft,
    version,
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
    const summaryErrorId = useId();
    const summaryRef = useRef<HTMLTextAreaElement>(null);
    const [language, setLanguage] = useState<Locale>(defaultLanguage);
    const editor = useRef<RichTextEditorHandle>(null);
    const { texts, saved, failure, setFailure, write, form } = useNoticeForm(everyLanguage(draft));
    const page = usePageRecord(form, { values: everyLanguage(draft), version }, () => editor.current?.focus());
    const [confirmPull, setConfirmPull] = useState(false);
    const [publishing, setPublishing] = useState(false);
    // The number the dialog was opened for: the page refreshes to the next one while it fades out
    const [publishingVersion, setPublishingVersion] = useState(nextVersion);
    const [summary, setSummary] = useState("");
    const [summaryMissing, setSummaryMissing] = useState(false);
    const [missingDefaultText, setMissingDefaultText] = useState(false);
    const [publishFailure, setPublishFailure] = useState<Refusal>();
    const [pending, startTransition] = useTransition();
    // The default language first, then the translations
    const languages = [defaultLanguage, ...locales.filter((locale) => locale !== defaultLanguage)];
    const changed = locales.filter((locale) => texts[locale] !== saved[locale]);
    const { ask, question } = useUnsavedChanges(changed.length > 0 || summary !== "", { staysOnPage: true });
    const blockedByContact = nextVersion === 1 && !hasContact;
    const showMissingDefaultText = missingDefaultText && !texts[defaultLanguage];

    /** Saves the languages changed; false when it was refused, which the form then shows. */
    async function save(): Promise<boolean> {
        if (changed.length === 0) return true;
        setFailure(undefined);
        const sent = Object.fromEntries(changed.map((locale) => [locale, texts[locale]]));
        const result = await call(saveNoticeDraftAction, churchId, { texts: sent }, page.version());
        if (!result.ok) {
            setFailure(result);
            return false;
        }
        page.stored(sent, { values: everyLanguage(result.data.texts), version: result.data.version });
        return true;
    }

    function onSave() {
        startTransition(async () => {
            if (await save()) {
                toast.success(t("draftSaved"));
                // eslint-disable-next-line advenia/refresh-with-reason -- saving the draft revalidates nothing
                router.refresh();
            }
        });
    }

    function openPublish() {
        if (!texts[defaultLanguage]) {
            setMissingDefaultText(true);
            setLanguage(defaultLanguage);
            if (language === defaultLanguage) editor.current?.focus();
            return;
        }
        setMissingDefaultText(false);
        setPublishingVersion(nextVersion);
        setSummaryMissing(false);
        setPublishFailure(undefined);
        setPublishing(true);
    }

    function onPublish() {
        if (publishingVersion > 1 && !summary.trim()) {
            setSummaryMissing(true);
            summaryRef.current?.focus();
            return;
        }
        startTransition(async () => {
            setPublishFailure(undefined);
            // The refusal is about the text, which the dialog covers
            if (!(await save())) return setPublishing(false);
            const result = await call(publishNoticeAction, churchId, { summary: summary.trim() || null });
            if (!result.ok) return setPublishFailure(result);
            toast.success(t("published", { version: result.data.number }));
            setPublishing(false);
            setSummary("");
            setSummaryMissing(false);
        });
    }

    async function onCopy() {
        if (await editor.current?.copy()) toast.success(t("textCopied"));
        else toast.error(t("copyTextFailed"));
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
                        const result = await call(pullNoticeReadyTextAction, churchId, page.version());
                        if (result.ok) {
                            page.stored({}, { values: everyLanguage(result.data.texts), version: result.data.version });
                            toast.success(t("readyTextPulled"));
                        }
                        return result;
                    }}
                />
                <p className="text-sm text-muted-foreground">{changed.length ? t("saveBeforePull") : t("pullReadyTextHint")}</p>
                <Tabs value={language} onValueChange={(value) => setLanguage(value as Locale)} className="gap-4">
                    <TabsList aria-label={t("languages")}>
                        {languages.map((locale) => (
                            <TabsTrigger key={locale} value={locale}>
                                {locale === defaultLanguage ? (
                                    t.rich("defaultLanguageTab", {
                                        language: localeNames[locale],
                                        name: (chunks) => <span lang={locale}>{chunks}</span>,
                                    })
                                ) : texts[locale] ? (
                                    <span lang={locale}>{localeNames[locale]}</span>
                                ) : (
                                    t.rich("emptyLanguageTab", {
                                        language: localeNames[locale],
                                        name: (chunks) => <span lang={locale}>{chunks}</span>,
                                    })
                                )}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                    {languages.map((locale) => (
                        <TabsContent key={locale} value={locale} className="flex flex-col gap-4">
                            <p className="text-muted-foreground text-sm">
                                {locale === defaultLanguage
                                    ? t("defaultLanguageHint")
                                    : t("translationHint", { language: localeNames[defaultLanguage] })}
                            </p>
                            <span id={`${labelId}-${locale}`} className="sr-only">
                                {t("draftEditorLabel", { language: localeNames[locale] })}
                            </span>
                            <OnDemand load={loadEditor} fallback={<RichTextEditorSkeleton html={saved[locale]} lang={locale} />}>
                                {({ RichTextEditor }) => (
                                    <RichTextEditor
                                        key={locale}
                                        ref={editor}
                                        value={texts[locale]}
                                        original={saved[locale]}
                                        onChange={(html) => {
                                            write(locale, html);
                                            if (locale === defaultLanguage && html) setMissingDefaultText(false);
                                        }}
                                        labelledBy={`${labelId}-${locale}`}
                                        lang={locale}
                                        disabled={pending}
                                    />
                                )}
                            </OnDemand>
                            {locale === defaultLanguage && showMissingDefaultText && (
                                <FieldError>{t("defaultLanguageRequired", { language: localeNames[defaultLanguage] })}</FieldError>
                            )}
                        </TabsContent>
                    ))}
                </Tabs>
                {blockedByContact && (
                    <p className="text-base" role="note">
                        {t("contactRequired")}{" "}
                        <Link href={settingsHref} prefetch={false} className="font-medium underline underline-offset-2">
                            {t("contactRequiredLink")}
                        </Link>
                    </p>
                )}
                <ActionFailure failure={failure} current={{ load: () => ask(page.load), loading: page.loading }}>
                    <Button type="button" size="sm" variant="outline" onClick={onCopy}>
                        {t("copyText")}
                    </Button>
                </ActionFailure>
            </CardContent>
            <CardFooter className="flex flex-wrap justify-end gap-2">
                <PendingButton
                    variant="outline"
                    onClick={onSave}
                    pending={pending && !publishing}
                    pendingLabel={tCommon("saving")}
                    disabled={changed.length === 0}>
                    {t("saveDraft")}
                </PendingButton>
                <Button onClick={openPublish} disabled={pending || blockedByContact}>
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
                        <p className="text-base font-medium">{t("answersForText")}</p>
                    ) : (
                        <Field data-invalid={summaryMissing || undefined}>
                            <FieldLabel htmlFor={summaryId}>{t("summary")}</FieldLabel>
                            <Textarea
                                ref={summaryRef}
                                id={summaryId}
                                value={summary}
                                required
                                maxLength={NOTICE_SUMMARY_MAX_LENGTH}
                                aria-invalid={summaryMissing || undefined}
                                aria-describedby={summaryMissing ? summaryErrorId : undefined}
                                onChange={(event) => {
                                    setSummary(event.target.value);
                                    if (summaryMissing && event.target.value.trim()) setSummaryMissing(false);
                                }}
                                rows={2}
                            />
                            <FieldDescription>{t("summaryHint")}</FieldDescription>
                            {summaryMissing && <FieldError id={summaryErrorId}>{t("summaryRequired")}</FieldError>}
                        </Field>
                    )}
                    <ActionFailure failure={publishFailure} />
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setPublishing(false)} disabled={pending}>
                            {tCommon("cancel")}
                        </Button>
                        <PendingButton onClick={onPublish} pending={pending} pendingLabel={t("publishing")}>
                            {t("publish", { version: publishingVersion })}
                        </PendingButton>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            {question}
        </Card>
    );
}
