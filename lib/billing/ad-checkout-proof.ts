/** A browser-only proof kept out of Stripe return URLs. */
export function adCheckoutProofCookieName(sessionId: string): string {
  return `qb_ad_checkout_proof_${sessionId}`;
}

export function createAdCheckoutProof(): string {
  return `${crypto.randomUUID()}${crypto.randomUUID()}`;
}

export async function hashAdCheckoutProof(proof: string): Promise<string> {
  const bytes = new TextEncoder().encode(proof);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
