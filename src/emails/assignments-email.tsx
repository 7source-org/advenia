import { Button, Heading, Section, Text } from "@react-email/components";
import { EmailLayout, emailStyles } from "./layout";

export type AssignmentEmailItem = {
    /** The Service's date and hours, written out in the recipient's language and the Church's time zone */
    when: string;
    service: string;
    /** "Ministry · Position" */
    role: string;
};

type AssignmentsEmailProps = {
    lang: string;
    preview: string;
    heading: string;
    intro: string;
    items: AssignmentEmailItem[];
    note?: string;
    button?: { label: string; url: string };
    footer: string;
};

/** A Notification listing the Assignments a change concerns, one block per Assignment. */
export function AssignmentsEmail({ lang, preview, heading, intro, items, note, button, footer }: AssignmentsEmailProps) {
    return (
        <EmailLayout lang={lang} preview={preview} footer={footer}>
            <Heading as="h1" style={emailStyles.heading}>
                {heading}
            </Heading>
            <Text style={emailStyles.text}>{intro}</Text>
            {items.map((item, index) => (
                <Section key={`${item.when}-${item.role}-${index}`} style={emailStyles.item}>
                    <Text style={emailStyles.itemTitle}>{item.when}</Text>
                    <Text style={emailStyles.itemText}>{item.service}</Text>
                    <Text style={emailStyles.itemText}>{item.role}</Text>
                </Section>
            ))}
            {button && (
                <Button href={button.url} style={emailStyles.button}>
                    {button.label}
                </Button>
            )}
            {note && <Text style={emailStyles.muted}>{note}</Text>}
        </EmailLayout>
    );
}
