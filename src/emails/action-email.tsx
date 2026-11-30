import type { DataProtectionContact } from "@/features/privacy/schemas";
import { Button, Heading, Text, Link } from "@react-email/components";
import { EmailLayout, emailStyles } from "./layout";

type ActionEmailProps = {
    lang: string;
    preview: string;
    heading: string;
    paragraphs: string[];
    buttonLabel: string;
    url: string;
    note?: string;
    footer: string;
    privacyFooter?: { label: string; url: string; contact: DataProtectionContact | null };
};

/** E-mail with a message and one call to action (reset password, verify e-mail, accept invite...). */
export function ActionEmail({ lang, preview, heading, paragraphs, buttonLabel, url, note, footer, privacyFooter }: ActionEmailProps) {
    return (
        <EmailLayout lang={lang} preview={preview} footer={footer}>
            <Heading as="h1" style={emailStyles.heading}>
                {heading}
            </Heading>
            {paragraphs.map((paragraph) => (
                <Text key={paragraph} style={emailStyles.text}>
                    {paragraph}
                </Text>
            ))}
            <Button href={url} style={emailStyles.button}>
                {buttonLabel}
            </Button>
            {note && <Text style={emailStyles.muted}>{note}</Text>}
            {privacyFooter && (
                <Text style={emailStyles.muted}>
                    <Link href={privacyFooter.url}>{privacyFooter.label}</Link>
                    {privacyFooter.contact && (
                        <>
                            {" "}
                            · {privacyFooter.contact.name} ·{" "}
                            <Link href={`mailto:${privacyFooter.contact.email}`}>{privacyFooter.contact.email}</Link>
                            {privacyFooter.contact.phone && <> · {privacyFooter.contact.phone}</>}
                        </>
                    )}
                </Text>
            )}
        </EmailLayout>
    );
}
