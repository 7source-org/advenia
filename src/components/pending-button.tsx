"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

type PendingButtonProps = React.ComponentProps<typeof Button> & {
    /** The work this button started is still running */
    pending: boolean;
    /** Shown meanwhile, naming the work ("Saving…"); default "Please wait…". An icon button has only its `aria-label`. */
    pendingLabel?: string;
};

/**
 * A button that starts work and shows it: a spinner with a text, further clicks (and Enter in its form) ignored, and the
 * focus kept on it. `disabled` is only for the other reasons it cannot be used. An icon button shows the spinner in place of
 * its icon and keeps its name.
 */
export function PendingButton({ pending, pendingLabel, disabled, children, ...props }: PendingButtonProps) {
    const t = useTranslations("Common");
    const icon = props.size?.startsWith("icon");
    return (
        <Button {...props} disabled={disabled || pending} focusableWhenDisabled={pending} aria-busy={pending || undefined}>
            {pending ? (
                <>
                    <Spinner data-icon={icon ? undefined : "inline-start"} />
                    {!icon && (pendingLabel ?? t("pleaseWait"))}
                </>
            ) : (
                children
            )}
        </Button>
    );
}
