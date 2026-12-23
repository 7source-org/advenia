"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { ExternalLinkIcon, Maximize2Icon, Minimize2Icon, SparklesIcon, XIcon } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { FollowedLink } from "./assistant-blocks";
import { AssistantWorkspace } from "./assistant-workspace";
import { assistantEvent, type AssistantRequest } from "./assistant-shortcut";
import type { AssistantChat } from "./use-assistant-chat";

type Props = { chat: AssistantChat; name: string; churchName: string; churchSlug: string };

/**
 * The assistant's entry point on every screen of a Church (Option 1): a pill fixed to the bottom-right of the window,
 * opening the Variant A popup. On desktop the popup is a non-modal dialog floating over the page, which it never
 * squeezes or reflows; on mobile it opens as a full-screen modal dialog with the same workspace.
 */
export function AssistantLauncher({ chat, name, churchName, churchSlug }: Props) {
    const t = useTranslations("AssistantChat");
    const mobile = useIsMobile();
    const pathname = usePathname();
    const [open, setOpen] = React.useState(false);
    const [expanded, setExpanded] = React.useState(false);
    const launcher = React.useRef<HTMLButtonElement | null>(null);
    const composer = React.useRef<HTMLTextAreaElement | null>(null);
    const page = `/${churchSlug}/chat`;

    const show = React.useCallback(() => {
        setOpen(true);
        requestAnimationFrame(() => composer.current?.focus());
    }, []);
    const close = () => {
        setOpen(false);
        requestAnimationFrame(() => launcher.current?.focus());
    };
    // Contextual shortcuts open the popup about what is on their screen.
    const { setContext } = chat;
    React.useEffect(() => {
        const listener = (event: Event) => {
            setContext((event as CustomEvent<AssistantRequest>).detail.context);
            show();
        };
        window.addEventListener(assistantEvent, listener);
        return () => window.removeEventListener(assistantEvent, listener);
    }, [setContext, show]);

    // The dedicated page shows the same workspace itself.
    if (pathname === page) return null;

    const workspace = (controls?: React.ReactNode) => (
        // On a phone the chat covers the page a reply links to; the desktop popup floats beside it and stays
        <FollowedLink value={mobile ? () => setOpen(false) : undefined}>
            <AssistantWorkspace
                chat={chat}
                name={name}
                churchName={churchName}
                composerRef={composer}
                onEscape={close}
                controls={controls}
            />
        </FollowedLink>
    );
    const toPage = (
        <Link
            href={page}
            prefetch={false}
            aria-label={t("openPage")}
            className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
            onClick={() => setOpen(false)}>
            <ExternalLinkIcon aria-hidden="true" />
        </Link>
    );

    return (
        <>
            {open && !mobile && (
                <section
                    id="assistant-popup"
                    role="dialog"
                    aria-modal="false"
                    aria-label={t("dialog", { name })}
                    className={cn(
                        "fixed right-5 bottom-20 z-40 flex max-h-[calc(100dvh-7rem)] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-2xl border bg-background shadow-2xl",
                        expanded ? "h-[640px] w-[560px]" : "h-[540px] w-[400px]",
                    )}>
                    {workspace(
                        <>
                            {toPage}
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={expanded ? t("reduce") : t("expand")}
                                aria-pressed={expanded}
                                onClick={() => setExpanded((value) => !value)}>
                                {expanded ? <Minimize2Icon aria-hidden="true" /> : <Maximize2Icon aria-hidden="true" />}
                            </Button>
                            <Button type="button" variant="ghost" size="icon-sm" aria-label={t("close")} onClick={close}>
                                <XIcon aria-hidden="true" />
                            </Button>
                        </>,
                    )}
                </section>
            )}
            {mobile && (
                <Dialog
                    open={open}
                    onOpenChange={(next, details) => {
                        // Esc closes a subview first: the workspace decides, then calls close.
                        if (!next && details.reason === "escape-key") return;
                        if (next) show();
                        else close();
                    }}>
                    <DialogContent
                        aria-modal="true"
                        showCloseButton={false}
                        initialFocus={composer}
                        finalFocus={launcher}
                        className="inset-0 flex h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none p-0 sm:max-w-none">
                        <DialogTitle className="sr-only">{t("dialog", { name })}</DialogTitle>
                        {workspace(
                            <>
                                {toPage}
                                <Button type="button" variant="ghost" size="icon-sm" aria-label={t("close")} onClick={close}>
                                    <XIcon aria-hidden="true" />
                                </Button>
                            </>,
                        )}
                    </DialogContent>
                </Dialog>
            )}
            <button
                ref={launcher}
                type="button"
                aria-expanded={open}
                aria-controls={open && !mobile ? "assistant-popup" : undefined}
                aria-label={
                    open
                        ? t("launcherClose", { name })
                        : [t("launcherOpen", { name }), ...(chat.attention ? [t("attention", { count: chat.attention })] : [])].join(", ")
                }
                onClick={() => (open ? close() : show())}
                className={cn(
                    "fixed right-5 bottom-5 z-40 inline-flex h-12 items-center gap-2 rounded-full px-4 shadow-xl transition-transform motion-safe:hover:scale-[1.02] focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none motion-safe:active:scale-[0.98]",
                    open ? "border bg-card text-foreground" : "bg-primary text-primary-foreground",
                )}>
                {open ? <XIcon className="size-5" aria-hidden="true" /> : <SparklesIcon className="size-5" aria-hidden="true" />}
                <span className="text-sm font-semibold">{open ? t("close") : name}</span>
                {/* Separates the name from its tag in the text the label must contain (WCAG 2.5.3) */}
                {!open && " "}
                {!open && (
                    <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-secondary-foreground uppercase">
                        {t("aiTag")}
                    </span>
                )}
                {/* What awaits the Person: confirmations to approve or review */}
                {!open && chat.attention > 0 && (
                    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-background px-1.5 text-xs font-semibold text-foreground">
                        {chat.attention}
                    </span>
                )}
            </button>
        </>
    );
}
