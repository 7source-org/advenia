import { describe, expect, it } from "vitest";
import { screen } from "./screening";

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

    it("leaves an unclear first request to the classifier, and reads follow-ups in their context", () => {
        expect(screen("Can you help me with something tomorrow morning?", first)).toEqual({ kind: "uncertain" });
        expect(screen("Can you help me with something tomorrow morning?", followUp)).toEqual({
            kind: "related",
            current: "Can you help me with something tomorrow morning?",
        });
    });

    it("never reads a word inside another one", () => {
        // An "escalator" is no "escala", and "codes" ask for no programming.
        expect(screen("Where is the escalator in this mall?", first)).toEqual({ kind: "uncertain" });
        expect(screen("My verification codes for Advenia do not arrive", first)).toMatchObject({ kind: "related" });
    });
});
