import { expect, it } from "vitest";
import { invitationCase } from "./invitation-case";

const email = "rosa@example.com";

it.each([
    ["acceptWithPassword", "no login has the e-mail", false, null],
    ["acceptWithPassword", "no login has the e-mail, whoever is signed in here", false, "ana@example.com"],
    ["signInFirst", "the e-mail has a login and nobody is signed in here", true, null],
    ["acceptAsInvitee", "that login is the one signed in", true, email],
    ["switchAccount", "another login is signed in", true, "ana@example.com"],
] as const)("%s: %s", (expected, _when, hasLogin, signedInAs) => {
    expect(invitationCase({ hasLogin, email }, signedInAs)).toBe(expected);
});
