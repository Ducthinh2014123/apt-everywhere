import {
  cookieFlags,
  decryptPayload,
  encryptPayload,
  jsonResponse,
  parseCookies,
} from "./auth.js";

const FORUM_COOKIE = "forum_session";
const encoder = new TextEncoder();

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hashPassword(password, saltHex = null) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return {
    salt: toHex(salt),
    hash: toHex(new Uint8Array(bits)),
  };
}

export async function verifyPassword(password, saltHex, expectedHash) {
  const { hash } = await hashPassword(password, saltHex);
  return timingSafeEqual(hash, expectedHash);
}

export function requireDb(env) {
  if (!env.FORUM_DB) {
    return jsonResponse(
      { error: "Forum database (FORUM_DB) is not bound in Cloudflare Pages yet." },
      503
    );
  }
  return null;
}

export async function getForumSession(request, env) {
  const cookies = parseCookies(request);
  const raw = cookies[FORUM_COOKIE];
  if (!raw || !env.SESSION_SECRET) return null;
  const data = await decryptPayload(raw, env.SESSION_SECRET);
  if (!data || !data.uid || !data.username) return null;
  if (typeof data.exp === "number" && Date.now() > data.exp) return null;
  return data;
}

export async function setForumCookie(request, env, user) {
  const token = await encryptPayload(
    {
      uid: user.id,
      username: user.username,
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    },
    env.SESSION_SECRET
  );
  return `${FORUM_COOKIE}=${encodeURIComponent(token)}; ${cookieFlags(request, 2592000)}`;
}

export function clearForumCookie(request) {
  return `${FORUM_COOKIE}=; ${cookieFlags(request, 0)}`;
}

export async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function validateUsername(username) {
  return typeof username === "string" && /^[a-zA-Z0-9_-]{3,24}$/.test(username.trim());
}

export function validateEmail(email) {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && email.length <= 120;
}
