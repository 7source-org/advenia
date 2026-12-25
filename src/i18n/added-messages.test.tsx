import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider, useFormatter, useTranslations } from "next-intl";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import { AddedMessages } from "./added-messages";
import { formats } from "./formats";

type Messages = typeof en;

function Texts() {
    const common = useTranslations("Common");
    const users = useTranslations("Users");
    const format = useFormatter();
    return (
        <p>
            {common("cancel")} | {users("title")} | {format.dateTime(new Date("2026-01-01T02:00:00Z"), { hour: "numeric", hour12: false })}
        </p>
    );
}

describe("AddedMessages", () => {
    it("keeps the messages around it, and their time zone", () => {
        render(
            <NextIntlClientProvider locale="en" timeZone="America/Sao_Paulo" formats={formats} messages={{ Common: en.Common } as Messages}>
                <AddedMessages locale="en" messages={{ Users: en.Users } as Messages}>
                    <Texts />
                </AddedMessages>
            </NextIntlClientProvider>,
        );

        expect(screen.getByText("Cancel | Users | 23")).toBeVisible();
    });
});
