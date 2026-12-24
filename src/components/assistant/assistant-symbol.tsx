import { SparklesIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** The assistant's symbol: AI sparkles on the brand's secondary surface. */
export function AssistantSymbol({ className }: { className?: string }) {
    return (
        <span
            aria-hidden="true"
            className={cn(
                "inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground ring-1 ring-border",
                className,
            )}>
            <SparklesIcon className="size-4" />
        </span>
    );
}
