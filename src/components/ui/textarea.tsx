"use client";

import * as React from "react";
import { cn } from "cn";
import { useErrorDescription } from "@/components/ui/field-error-context";

// Fix: the design system's field: 48 px, 16 px text and the raised surface in both themes
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
    const describedBy = useErrorDescription(props);
    return (
        <textarea
            data-slot="textarea"
            className={cn(
                "flex field-sizing-content min-h-28 w-full rounded-lg border border-input bg-card px-3.5 py-3 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
                className,
            )}
            {...props}
            aria-describedby={describedBy}
        />
    );
}

export { Textarea };
