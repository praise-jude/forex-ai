/**
 * The version of the terms, privacy policy and risk warning a customer agrees to at sign-up. Bump it
 * whenever the wording changes, so a customer's saved consent says exactly which text they accepted.
 * The wording itself is a DRAFT until a lawyer has reviewed it (the legal pages say so).
 */
export const LEGAL_VERSION = "2026-12-03-draft";

/** A short-lived cookie that carries "the customer ticked the box" through the Google sign-in round trip. */
export const TERMS_COOKIE_NAME = "terms_accepted";
export const TERMS_COOKIE_TTL_SECONDS = 10 * 60;
