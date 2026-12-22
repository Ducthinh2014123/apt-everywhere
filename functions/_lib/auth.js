const COOKIE_SESSION = "gh_session";
const COOKIE_STATE = "gh_oauth_state";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(secret) {
  const raw = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function deriveHmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function encryptPayload(payload, secret) {
  if (!secret) throw new Error("SESSION_SECRET is not configured");
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = encoder.encode(JSON.stringify(payload));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data));
  return `${toBase64Url(iv)}.${toBase64Url(ciphertext)}`;
}

export async function decryptPayload(token, secret) {
  if (!secret || !token || !token.includes(".")) return null;
  const [ivPart, cipherPart] = token.split(".");
  if (!ivPart || !cipherPart) return null;
  try {
    const key = await deriveAesKey(secret);
    const iv = fromBase64Url(ivPart);
    const ciphertext = fromBase64Url(cipherPart);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    return JSON.parse(decoder.decode(plain));
  } catch {
    return null;
  }
}

export async function signValue(value, secret) {
  const key = await deriveHmacKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
  return `${value}.${toBase64Url(sig)}`;
}

export async function verifySignedValue(signed, secret) {
  if (!secret || !signed || !signed.includes(".")) return null;
  const idx = signed.lastIndexOf(".");
  const value = signed.slice(0, idx);
  const sigPart = signed.slice(idx + 1);
  try {
    const key = await deriveHmacKey(secret);
    const ok = await crypto.subtle.verify("HMAC", key, fromBase64Url(sigPart), encoder.encode(value));
    return ok ? value : null;
  } catch {
    return null;
  }
}

export function parseCookies(request) {
  const header = request.headers.get("Cookie") || "";
  const out = {};
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function cookieFlags(request, maxAge) {
  const isHttps = new URL(request.url).protocol === "https:";
  const secure = isHttps ? "; Secure" : "";
  return `HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

export async function getSession(request, env) {
  const cookies = parseCookies(request);
  const raw = cookies[COOKIE_SESSION];
  if (!raw) return null;
  const data = await decryptPayload(raw, env.SESSION_SECRET);
  if (!data || !data.access_token || !data.login) return null;
  if (typeof data.exp === "number" && Date.now() > data.exp) return null;
  return data;
}

export function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

export { COOKIE_SESSION, COOKIE_STATE };
