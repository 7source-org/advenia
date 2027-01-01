import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The editor's own box, toolbar and text, so that the skeleton is as tall as it. */
export const EDITOR_BOX = "rounded-lg border bg-background";
export const EDITOR_TOOLBAR = "flex flex-wrap gap-1 border-b p-1";
export const EDITOR_TEXT = "rich-text min-h-64 px-3 py-2";

/** How the editor lays its text out (ProseMirror's own styles, loaded with it): without them a line may break elsewhere. */
const AS_IN_EDITOR = '[font-feature-settings:"liga"_0] [font-variant-ligatures:none] [&_:is(p,h2,h3,li)]:whitespace-break-spaces';

/** The buttons of the editor's toolbar */
const BUTTONS = 7;

/** The rich text editor while its code arrives (`OnDemand`): the text can be read already, and nothing moves when it can be edited. */
export function RichTextEditorSkeleton({ html, lang }: { html: string; lang?: string }) {
    const t = useTranslations("Common");
    return (
        <div className={EDITOR_BOX}>
            <p role="status" className="sr-only">
                {t("loading")}
            </p>
            <div className={EDITOR_TOOLBAR} aria-hidden="true">
                {Array.from({ length: BUTTONS }, (_, index) => (
                    <Skeleton key={index} className="size-10 pointer-coarse:h-11" />
                ))}
            </div>
            {/* Safe: a kept text, sanitised against the notice's allowlist on every save */}
            <div lang={lang} className={cn(EDITOR_TEXT, AS_IN_EDITOR)} dangerouslySetInnerHTML={{ __html: html }} />
        </div>
    );
}
