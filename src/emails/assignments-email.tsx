import type { StandaloneVerse } from "@/features/welcome-phrases/schemas";
import { Button, Heading, Link, Section, Text } from "@react-email/components";
import { EmailLayout, emailStyles } from "./layout";

export type AssignmentEmailItem = {
    /** The Service's date and hours, written out in the recipient's language and the Church's time zone */
    when: string;
    service: string;
    /** "Ministry · Position" */
    role: string;
    /** What happened to it ("Changed", "Service cancelled"...); none in a Notification of new Assignments only */
    label?: string;
    /** What it was before ("Before: ...") */
    before?: string;
    /** Confirm or decline it without signing in */
    response?: { label: string; url: string };
};

type AssignmentsEmailProps = {
    lang: string;
    preview: string;
    heading: string;
    intro: string;
    items: AssignmentEmailItem[];
    note?: string;
    /** The Ministries' notes, each written out ("Note from Music: ...") */
    notes?: string[];
    button?: { label: string; url: string };
    /** A Bible verse that ends the message, its reference on a line of its own */
    verse?: StandaloneVerse;
    /** A reminder's way out: turns reminders off (after a confirmation on the page it opens) */
    stop?: { label: string; url: string };
    footer: string;
};

/** A Notification listing the Assignments a change concerns, one block per Assignment. */
export function AssignmentsEmail({
    lang,
    preview,
    heading,
    intro,
    items,
    note,
    notes,
    button,
    verse,
    stop,
    footer,
}: AssignmentsEmailProps) {
    return (
        <EmailLayout lang={lang} preview={preview} footer={footer}>
            <Heading as="h1" style={emailStyles.heading}>
                {heading}
            </Heading>
            <Text style={emailStyles.text}>{intro}</Text>
            {items.map((item, index) => (
                <Section key={`${item.when}-${item.role}-${index}`} style={emailStyles.item}>
                    {item.label && <Text style={emailStyles.itemLabel}>{item.label}</Text>}
                    <Text style={emailStyles.itemTitle}>{item.when}</Text>
                    <Text style={emailStyles.itemText}>{item.service}</Text>
                    <Text style={emailStyles.itemText}>{item.role}</Text>
                    {item.before && <Text style={emailStyles.muted}>{item.before}</Text>}
                    {item.response && (
                        <Link href={item.response.url} style={emailStyles.link}>
                            {item.response.label}
                        </Link>
                    )}
                </Section>
            ))}
            {notes?.map((text) => (
                <Text key={text} style={emailStyles.text}>
                    {text}
                </Text>
            ))}
            {button && (
                <Button href={button.url} style={emailStyles.button}>
                    {button.label}
                </Button>
            )}
            {note && <Text style={emailStyles.muted}>{note}</Text>}
            {verse && (
                <Text style={emailStyles.verse}>
                    <i>{verse.text}</i>
                    <br />
                    {verse.reference}
                </Text>
            )}
            {stop && (
                <Text style={emailStyles.ownLine}>
                    <Link href={stop.url} style={emailStyles.link}>
                        {stop.label}
                    </Link>
                </Text>
            )}
        </EmailLayout>
    );
}
