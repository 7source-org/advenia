import { Body, Container, Head, Hr, Html, Preview, Section, Text } from "@react-email/components";
import type { ReactNode } from "react";

// Shared frame of every e-mail. E-mail clients don't support CSS variables or external styles:
// colors are inline here — they must follow the Advenia design system (see docs/product/README.md).
const colors = { background: "#f4f4f5", card: "#ffffff", text: "#18181b", muted: "#71717a", border: "#e4e4e7" };

type EmailLayoutProps = {
    lang: string;
    preview: string;
    footer: string;
    children: ReactNode;
};

export function EmailLayout({ lang, preview, footer, children }: EmailLayoutProps) {
    return (
        <Html lang={lang}>
            <Head />
            <Preview>{preview}</Preview>
            <Body style={{ backgroundColor: colors.background, fontFamily: "Helvetica, Arial, sans-serif", margin: 0, padding: "24px 0" }}>
                <Container
                    style={{
                        backgroundColor: colors.card,
                        border: `1px solid ${colors.border}`,
                        borderRadius: 8,
                        color: colors.text,
                        maxWidth: 480,
                        padding: 32,
                    }}>
                    <Section>{children}</Section>
                    <Hr style={{ borderColor: colors.border, margin: "24px 0" }} />
                    <Text style={{ color: colors.muted, fontSize: 12, margin: 0 }}>{footer}</Text>
                </Container>
            </Body>
        </Html>
    );
}

export const emailStyles = {
    heading: { fontSize: 20, fontWeight: 600, margin: "0 0 16px" },
    text: { fontSize: 14, lineHeight: "22px", margin: "0 0 16px" },
    muted: { color: colors.muted, fontSize: 12, lineHeight: "18px", margin: "16px 0 0" },
    item: { borderLeft: `3px solid ${colors.border}`, margin: "0 0 12px", padding: "4px 0 4px 12px" },
    itemTitle: { fontSize: 14, fontWeight: 600, lineHeight: "20px", margin: 0 },
    itemText: { color: colors.muted, fontSize: 13, lineHeight: "18px", margin: 0 },
    itemLabel: {
        fontSize: 12,
        fontWeight: 600,
        letterSpacing: "0.02em",
        lineHeight: "18px",
        margin: 0,
        textTransform: "uppercase" as const,
    },
    link: { color: colors.text, display: "inline-block", fontSize: 13, fontWeight: 600, margin: "6px 0 0", textDecoration: "underline" },
    verse: { color: colors.muted, fontSize: 13, lineHeight: "20px", margin: "16px 0 0" },
    /** Around a link after the button: both are inline and would sit side by side */
    ownLine: { margin: "12px 0 0" },
    button: {
        backgroundColor: colors.text,
        borderRadius: 6,
        color: "#ffffff",
        display: "inline-block",
        fontSize: 14,
        fontWeight: 600,
        padding: "10px 18px",
        textDecoration: "none",
    },
} as const;
