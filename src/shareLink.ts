// Tour als Link teilen ohne Server (Nutzer 02.12.2026): Tourdaten als JSON, komprimiert (deflate-raw) und
// Base64url-kodiert hinter „#t=“ in der Adresse. Der Teil hinter „#“ wird nicht an den Server geschickt.

export const LINK_PREFIX = "#t=";
/** längere Links scheitern in manchen Messengern/Browsern – dann lieber als Datei/GPX teilen */
export const MAX_LINK_CHARS = 60000;

function toB64url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(t: string): Uint8Array {
  const s = atob(t.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((t.length + 3) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** Daten → Link-Teil (ohne „#t=“) */
export async function encodeShare(data: unknown): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(data));
  return toB64url(await pipe(raw, new CompressionStream("deflate-raw")));
}

/** Link-Teil → Daten; wirft bei beschädigtem Link */
export async function decodeShare<T = unknown>(code: string): Promise<T> {
  const raw = await pipe(fromB64url(code.trim()), new DecompressionStream("deflate-raw"));
  return JSON.parse(new TextDecoder().decode(raw)) as T;
}

/** „#t=…“ aus einer Adresse/einem Hash holen */
export function shareCodeFrom(hashOrUrl: string): string | null {
  const i = hashOrUrl.indexOf(LINK_PREFIX);
  return i >= 0 ? hashOrUrl.slice(i + LINK_PREFIX.length) : null;
}
