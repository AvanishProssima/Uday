/**
 * The STOP keyword's mechanical text matcher (ticket #460; CONTEXT.md
 * "STOP": an inbound message consisting solely of "stop", any case).
 *
 * Deliberately DB-free and dependency-free: the consent boundary's pure
 * half, testable in the DB-free WhatsApp lane. The state-changing half is
 * `applyWhatsAppStop` (phone_bindings.ts) — the F5 seam the voice-note path
 * (probe finding F5 / spec amendment 4) shares: WA-6's transcription calls
 * it with source "transcribed_stop" once inbound audio is transcribed.
 */
export function isStopWhatsAppText(text: string): boolean {
  return /^stop$/i.test(text.trim());
}
