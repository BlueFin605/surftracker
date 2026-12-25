/** A typed number. Blank stays undefined, never zero; anything else unreadable becomes NaN, which the rules refuse. */
export const typedNumber = (text: string): number | undefined => (text.trim() === '' ? undefined : Number(text));
