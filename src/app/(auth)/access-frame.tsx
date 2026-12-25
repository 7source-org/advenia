import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { cn } from "@/lib/utils";

/** `card`: something to fill in or answer. `document`: something to read, such as a Privacy notice or a person's data. */
const WIDTHS = { card: "max-w-sm", document: "max-w-3xl" };

type AccessFrameProps = { width?: keyof typeof WIDTHS; children: ReactNode };

/** What every page outside the shell shows its content in: the logo above it, in the width the page chooses. */
export function AccessFrame({ width = "card", children }: AccessFrameProps) {
    return (
        <div className={cn("flex w-full flex-col gap-6", WIDTHS[width])}>
            <Logo className="justify-center" />
            {children}
        </div>
    );
}
