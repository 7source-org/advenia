/**
 * Whether a key belongs to an input method that is composing (Japanese, accents on some keyboards): Enter then accepts
 * what it suggests and Esc gives it up, and neither is for the page. Safari ends the composition before that Enter and
 * tells it only by its code, 229.
 */
export const isComposing = ({ nativeEvent }: { nativeEvent: KeyboardEvent }) => nativeEvent.isComposing || nativeEvent.keyCode === 229;
