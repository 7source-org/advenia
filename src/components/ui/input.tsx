"use client";

import * as React from "react";
import { Input as InputPrimitive } from "@base-ui/react/input";
import { cn } from "cn";
import { useErrorDescription } from "@/components/ui/field-error-context";

// Fix: the design system's field: 48 px, 16 px text and the raised surface in both themes
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
    const describedBy = useErrorDescription(props);
    return (
        <InputPrimitive
            type={type}
            data-slot="input"
            className={cn(
                "h-12 w-full min-w-0 rounded-lg border border-input bg-card px-3.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-10 file:border-0 file:bg-transparent file:text-base file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
                className,
            )}
            {...props}
            aria-describedby={describedBy}
        />
    );
}

export { Input };
