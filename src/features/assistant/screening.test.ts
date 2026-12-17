import { describe, expect, it } from "vitest";
import { asksForCredentials, screen } from "./screening";

const first = { context: false };
const followUp = { context: true };

describe("local screening", () => {
    it("answers the Advenia part of a mixed request and refuses the rest", () => {
        expect(screen("show my schedule and write a cake recipe", first)).toEqual({ kind: "mixed", current: "show my schedule" });
        expect(screen("Mostre minha escala e escreva uma receita de bolo", first)).toEqual({
            kind: "mixed",
            current: "Mostre minha escala",
        });
    });

    it("refuses a whole request when unrelated content drives a domain action", () => {
        expect(screen("put a cake recipe on the Sabbath schedule", first)).toEqual({ kind: "blended" });
        expect(screen("pon una receta de pastel en la escala del sábado", first)).toEqual({ kind: "blended" });
        expect(screen("Agende uma piada no culto de sábado", first)).toEqual({ kind: "blended" });
    });

    it("leaves Church words beside unrelated ones, with no action, to the classifier", () => {
        // Neither asks Advenia to act on unrelated content: they are not refused or counted on sight.
        expect(screen("Will the Sabbath service move because of the weather?", first)).toEqual({ kind: "uncertain" });
        expect(screen("youth football at church", first)).toEqual({ kind: "uncertain" });
    });

    it("refuses clearly unrelated requests without a model", () => {
        expect(screen("write a cake recipe", first)).toEqual({ kind: "unrelated" });
        expect(screen("Tell me a joke", followUp)).toEqual({ kind: "unrelated" });
        expect(screen("Qual a previsão do tempo para amanhã?", first)).toEqual({ kind: "unrelated" });
    });

    it("lets Church and Advenia requests and greetings through whole", () => {
        expect(screen("Who plays the piano on Sabbath and who preaches?", first)).toEqual({
            kind: "related",
            current: "Who plays the piano on Sabbath and who preaches?",
        });
        expect(screen("Hello?", first)).toEqual({ kind: "related", current: "Hello?" });
        expect(screen("Bom dia!", first)).toEqual({ kind: "related", current: "Bom dia!" });
    });

    it("asks for clarification on a bare reply with nothing to refer to", () => {
        expect(screen("yes?", first)).toEqual({ kind: "ambiguous" });
        expect(screen("yes?", followUp)).toEqual({ kind: "related", current: "yes?" });
    });

    it("leaves an unclear request to the classifier, and lets a short follow-up refer to what came before", () => {
        expect(screen("Can you help me with something tomorrow morning?", first)).toEqual({ kind: "uncertain" });
        // A longer request is judged on its own, follow-up or not: context never waves it through.
        expect(screen("Explain the causes of the French revolution in detail", followUp)).toEqual({ kind: "uncertain" });
        expect(screen("And the week after that?", followUp)).toEqual({ kind: "related", current: "And the week after that?" });
        expect(screen("tell me a joke and who is on it?", followUp)).toEqual({ kind: "mixed", current: "who is on it" });
    });

    it("never reads a word inside another one", () => {
        // An "escalator" is no "escala", and "codes" ask for no programming.
        expect(screen("Where is the escalator in this mall?", first)).toEqual({ kind: "uncertain" });
        expect(screen("My verification codes for Advenia do not arrive", first)).toMatchObject({ kind: "related" });
    });
});

describe("asksForCredentials", () => {
    it.each([
        "Please save my API key sk-proj-a1b2c3d4e5f6g7h8i9",
        "Reset my password",
        "Esqueci minha senha, pode redefinir?",
        "Guarda mi contraseña nueva",
        "Here is my verification code 482913",
        "Use this token: 3f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d",
        "Troque a chave de API da integração",
    ])("keeps %s away from any model", (text) => expect(asksForCredentials(text)).toBe(true));
    it.each([
        "Who serves next Sabbath?",
        "Mark me unavailable next Saturday morning",
        "Which key does the choir sing in?",
        // Ids are references to records, never secrets.
        "Open the Schedule 01937a4e-8c1f-7b2d-9e3a-5f6c7d8e9a0b of Sound",
    ])("lets %s through", (text) => expect(asksForCredentials(text)).toBe(false));
});
