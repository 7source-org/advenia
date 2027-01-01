"use client";

import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";

const Toaster = ({ ...props }: ToasterProps) => {
    const { theme = "system" } = useTheme();
    const t = useTranslations("Common");

    return (
        <Sonner
            theme={theme as ToasterProps["theme"]}
            className="toaster group"
            // Fix: at the bottom they cover the end of the page, the assistant's launcher and, on a phone, the chat's field.
            // On a wide screen they fit over the header, between its two groups; on a phone they go below it.
            position="top-center"
            offset={{ top: "0.5rem" }}
            mobileOffset={{ top: "4rem" }}
            icons={{
                success: <CircleCheckIcon className="size-4" />,
                info: <InfoIcon className="size-4" />,
                warning: <TriangleAlertIcon className="size-4" />,
                error: <OctagonXIcon className="size-4" />,
                loading: <Spinner />,
            }}
            style={
                {
                    "--normal-bg": "var(--popover)",
                    "--normal-text": "var(--popover-foreground)",
                    "--normal-border": "var(--border)",
                    "--border-radius": "var(--radius)",
                    // Fix: sonner's own 13 px is the size of a badge
                    fontSize: "1rem",
                } as React.CSSProperties
            }
            toastOptions={{
                // Fix: "Close toast" in English otherwise
                closeButtonAriaLabel: t("closeToast"),
                classNames: {
                    toast: "cn-toast",
                },
            }}
            {...props}
        />
    );
};

export { Toaster };
