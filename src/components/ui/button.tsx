import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

// Fix: the design system's sizes (control-sm, -md and -lg: 40, 48 and 56 px) and type; shadcn's 32 px and 14 px were too small
// for people who use the app a few times a month. `xs` is only for a control inside another (a chat's message, a field)
// Fix: names what animates instead of every property; the press does not move with reduced motion
const unmergedButtonVariants = cva(
    "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent text-base font-semibold whitespace-nowrap transition-[color,background-color,border-color,box-shadow,translate,opacity] outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
    {
        variants: {
            variant: {
                // Fix: the design system's hover; shadcn's `bg-primary/80` left the text under WCAG AA's 4.5:1 in both themes
                default: "bg-primary text-primary-foreground hover:bg-primary-hover",
                // Fix: the design system's secondary button (surface-raised on a border-strong edge, both themes); shadcn's
                // --border edge vanished on the Advenia background
                outline: "border-input bg-card hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
                secondary:
                    "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
                ghost: "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
                // Fix: the design system's danger button (its edge and text, on the raised surface); shadcn's tint was under 4.5:1
                destructive:
                    "border-destructive bg-card text-destructive hover:bg-destructive-soft focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
                link: "text-primary underline-offset-4 hover:underline",
            },
            size: {
                default: "h-12 gap-2 px-5 has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4",
                xs: "h-8 gap-1 rounded-md px-2.5 text-sm in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-4",
                sm: "h-10 gap-1.5 px-3.5 text-[0.9375rem] has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3 [&_svg:not([class*='size-'])]:size-4",
                lg: "h-14 gap-2 px-6 text-[1.0625rem] has-data-[icon=inline-end]:pr-5 has-data-[icon=inline-start]:pl-5",
                icon: "size-12",
                "icon-xs": "size-8 rounded-md in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-4",
                "icon-sm": "size-10",
                "icon-lg": "size-14",
            },
        },
        defaultVariants: {
            variant: "default",
            size: "default",
        },
    },
);

// Fix: merged like Button's own className, so a variant's border color wins over the base `border-transparent` when
// a Link takes `buttonVariants(...)` directly (ui.md's way to make a link look like a button)
const buttonVariants = (...args: Parameters<typeof unmergedButtonVariants>) => cn(unmergedButtonVariants(...args));

function Button({
    className,
    variant = "default",
    size = "default",
    ...props
}: ButtonPrimitive.Props & VariantProps<typeof unmergedButtonVariants>) {
    return <ButtonPrimitive data-slot="button" className={buttonVariants({ variant, size, className })} {...props} />;
}

export { Button, buttonVariants };
