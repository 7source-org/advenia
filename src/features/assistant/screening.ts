// Local, deterministic screening of a request before any model sees it (identical for every model and channel). It
// recognizes Church and Advenia vocabulary and clearly unrelated requests in English, Portuguese and Spanish; what it
// cannot tell goes to the classifier, and what has nothing to refer to asks for clarification.

/**
 * - related: answer `current` (the whole message)
 * - mixed: answer `current` (its Church/Advenia parts) and refuse the rest
 * - unrelated / blended: refuse it all (blended: an action on Church data carries unrelated content), without a model
 * - ambiguous: ask for clarification, without a model
 * - uncertain: ask the classifier
 */
export type Screening = { kind: "related" | "mixed"; current: string } | { kind: "unrelated" | "blended" | "ambiguous" | "uncertain" };

/** Whether the request has something to refer to: earlier turns of its conversation, or the screen it came from. */
export type ScreeningContext = { context: boolean };

const words = (list: string) => new RegExp(`\\b(?:${list})\\b`);
// Matched on lowercase text without accents.
const domain = words(
    [
        "schedules?|scheduled|escalas?|escalad[oa]s?|escalar",
        "services?|cultos?|servicos?|servicios?",
        "ministr(?:y|ies)|ministerios?",
        "church(?:es)?|igrejas?|iglesias?|congregation|congregacao|congregacion",
        "sabbath|sabado|sabados",
        "assignments?|designac(?:ao|oes)|asignacion(?:es)?",
        "swaps?|trocas?|trocar|intercambios?",
        "notifications?|notificac(?:ao|oes)|notificacion(?:es)?|reminders?|lembretes?|recordatorios?",
        "advenia|login|password|senha|contrasena|account|conta|cuenta|whatsapp|privacy|privacidade|privacidad",
        "availability|unavailab(?:le|ility)|disponibilidade|indisponibilidade|disponibilidad|indisponible|indisponivel",
        "positions?|funcoes|funciones|roles?|volunteers?|voluntari[oa]s?",
        "deacon(?:ess)?|diacon[oa]s?|diaconisa|elders?|anciao|ancian[oa]s?|pastor(?:es)?|leaders?|lideres?|lider",
        "choir|coral|coro|worship|louvor|adoracao|adoracion|sermon|sermao|preach(?:es|ing)?|pregar|prega|predicar|predica",
        "piano|organ|orgao|organo|music(?:ians?)?|musica|musicos?",
        "youth|jovens|jovenes|pathfinders?|desbravadores|conquistadores|sabbath school|escola sabatina|escuela sabatica",
        "members?|membros?|miembros?|prayer|oracao|oracion|bible|biblia|reports?|relatorios?|informes?",
    ].join("|"),
);
const offTopic = words(
    [
        "recipes?|receitas?|recetas?|cook(?:ing)?|cozinhar|cocinar",
        "poems?|poemas?|poetry|poesia",
        "jokes?|piadas?|chistes?",
        "horoscopes?|horoscopos?|zodiac|zodiaco",
        "bitcoin|crypto(?:currency)?|criptomoedas?|criptomonedas?|stock market|bolsa de valores",
        "football|soccer|futebol|futbol|nba|nfl|lottery|loteria",
        "movies?|filmes?|peliculas?|netflix",
        "weather|previsao do tempo|pronostico del tiempo",
        "homework|dever de casa|licao de casa|tarea escolar",
        "essays?|redacao|ensayos?",
        "python|javascript|programming|programacao|programacion|write code|escreva (?:um )?codigo|escribe (?:un )?codigo",
        "capital (?:of|da|do|de) [a-z]+",
    ].join("|"),
);
// Asking Advenia to act: what turns Church words beside unrelated ones into a blended request.
const action = words(
    [
        "put|add|insert|include|send|post|publish|assign|notify|remind|announce|create|replace|change|set|share|attach",
        "coloque|coloca|ponha|poe|adicione|adiciona|inclua|inclui|envie|envia|mande|manda|publique|publica|agende",
        "designe|designa|notifique|notifica|avise|avisa|crie|cria|troque|troca|anexe|anexa|escalar|escale",
        "pon|pone|ponga|agrega|agregue|anade|anada|incluye|incluya|envie|programa|programe|asigna|asigne|crea|cree",
        "cambia|cambie|comparte|comparta",
    ].join("|"),
);
const greeting =
    /^(?:hi|hello|hey|good (?:morning|afternoon|evening)|oi|ola|bom dia|boa tarde|boa noite|hola|buen(?:os|as) (?:dias|tardes|noches)|thanks|thank you|obrigad[oa]|gracias)\b/;
// Independent parts of one message: sentences, and clauses joined by "and", "also", "then"…
const separators = /[.;!?\n,]+|\s+(?:and|also|then|e|também|tambem|depois|y|también|tambien|además|ademas|luego)\s+/iu;

export const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
// A follow-up this short may only refer to what came before ("and next week?"); a longer one is judged on its own.
const followUpWords = 6;
const wordCount = (text: string) => text.trim().split(/\s+/).length;

export function screen(text: string, { context }: ScreeningContext): Screening {
    const clauses = text
        .split(separators)
        .map((clause) => clause.trim())
        .filter(Boolean)
        .map((clause) => {
            const plain = normalize(clause);
            return { clause, plain, church: domain.test(plain), unrelated: offTopic.test(plain) };
        });
    const both = clauses.filter((c) => c.church && c.unrelated);
    if (both.some((c) => action.test(c.plain))) return { kind: "blended" };
    // Church words beside unrelated ones, with nothing to do with them: only the classifier can tell.
    if (both.length) return { kind: "uncertain" };
    const unrelated = clauses.filter((c) => c.unrelated);
    // In context, a short clause naming nothing may refer to what came before: it counts as part of the conversation.
    const kept = clauses.filter((c) => !c.unrelated && (c.church || (context && wordCount(c.clause) <= followUpWords)));
    if (unrelated.length) return kept.length ? { kind: "mixed", current: kept.map((c) => c.clause).join(", ") } : { kind: "unrelated" };
    const plain = normalize(text.trim());
    const followUp = context && wordCount(text) <= followUpWords;
    if (clauses.some((c) => c.church) || followUp || greeting.test(plain)) return { kind: "related", current: text };
    return !context && wordCount(text) <= 3 ? { kind: "ambiguous" } : { kind: "uncertain" };
}

// Credentials: the assistant never receives them. Matched on lowercase text without accents, like the rest.
const credential = words(
    [
        "passwords?|passcodes?|senhas?|contrasenas?",
        "api keys?|chaves? de api|claves? de api|access keys?|tokens?|secrets?|segredos?|secretos?",
        "(?:two-factor|2fa|authentication|verification|security|one-time) codes?|2fa|totp",
        "codigos? de (?:verificacao|autenticacao|seguranca|verificacion|autenticacion|seguridad)",
    ].join("|"),
);
const credentialAct = words(
    [
        "save|store|keep|set|change|reset|update|enter|recover|forgot|remember|use|here(?:'s| is)|my",
        "salve|salva|guarde|guarda|defina|mude|muda|troque|redefina|redefinir|recupere|esqueci|use|minha|meu|aqui esta",
        "guarda|guarde|cambia|cambie|restablece|restablecer|recupera|olvide|usa|mi|aqui esta",
    ].join("|"),
);
// What a credential looks like: provider key prefixes, or one long run of letters and digits mixed.
const secretValue =
    /\b(?:sk|pk|rk|ghp|gho|ghs|xox[abprs]|akia|aiza)[-_]?[a-z0-9_-]{12,}|\b(?=[a-z0-9_-]*\d)(?=[a-z0-9_-]*[a-z])[a-z0-9_-]{32,}\b/;

/** A record id (UUID): a reference people copy from a link, never a secret. */
const uuid = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;

/**
 * Whether a request hands over or asks to handle a credential (a password, an authentication code, an API key or
 * another secret). It is answered with a fixed pointer to Advenia's secure forms and never reaches a model.
 */
export function asksForCredentials(text: string) {
    const plain = normalize(text);
    return secretValue.test(plain.replace(uuid, " ")) || (credential.test(plain) && credentialAct.test(plain));
}
