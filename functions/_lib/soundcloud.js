const TOKEN_URL = "https://secure.soundcloud.com/oauth/token";
const API_BASE = "https://api.soundcloud.com";

let cachedToken = null;
let cachedExpiresAt = 0;

/**
 * Fetch with an explicit AbortController timeout (Cloudflare Workers compatible).
 * @param {string} url
 * @param {RequestInit} [options]
 * @param {number} [timeoutMs]
 * @returns {Promise<Response>}
 */
export async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Obtain or reuse a SoundCloud OAuth2 client_credentials access token.
 * @param {Record<string, any>} env
 * @param {boolean} [forceRefresh]
 * @returns {Promise<string>}
 */
export async function getSoundCloudToken(env, forceRefresh = false) {
  const clientId = String(env?.SOUNDCLOUD_CLIENT_ID || "").trim();
  const clientSecret = String(env?.SOUNDCLOUD_CLIENT_SECRET || "").trim();
  if (!clientId || !clientSecret) {
    const err = new Error("SoundCloud credentials are not configured");
    err.status = 503;
    throw err;
  }

  const now = Date.now();
  if (!forceRefresh && cachedToken && now < cachedExpiresAt) {
    return cachedToken;
  }

  const basicAuth = btoa(`${clientId}:${clientSecret}`);
  const res = await fetchWithTimeout(TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "application/json; charset=utf-8",
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basicAuth}`,
    },
    body: "grant_type=client_credentials",
  });

  if (!res.ok) {
    const err = new Error(`SoundCloud OAuth failed (${res.status})`);
    err.status = 502;
    throw err;
  }

  const data = await res.json();
  if (!data?.access_token) {
    const err = new Error("SoundCloud OAuth returned no access_token");
    err.status = 502;
    throw err;
  }

  const expiresInSec = Number(data.expires_in) || 3600;
  cachedToken = data.access_token;
  cachedExpiresAt = now + Math.max(60, expiresInSec - 60) * 1000;
  return cachedToken;
}

/**
 * Perform an authenticated SoundCloud API request with automatic 401 token refresh.
 * @param {Record<string, any>} env
 * @param {string} pathOrUrl
 * @param {RequestInit} [options]
 * @param {number} [timeoutMs]
 * @returns {Promise<Response>}
 */
export async function scFetch(env, pathOrUrl, options = {}, timeoutMs = 8000) {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${API_BASE}${pathOrUrl}`;
  let token = await getSoundCloudToken(env, false);

  let res = await fetchWithTimeout(
    url,
    {
      ...options,
      headers: {
        ...(options.headers || {}),
        Authorization: `OAuth ${token}`,
      },
    },
    timeoutMs
  );

  if (res.status === 401) {
    token = await getSoundCloudToken(env, true);
    res = await fetchWithTimeout(
      url,
      {
        ...options,
        headers: {
          ...(options.headers || {}),
          Authorization: `OAuth ${token}`,
        },
      },
      timeoutMs
    );
  }

  return res;
}

/**
 * Normalize a raw SoundCloud track object into safe, minimal UI fields.
 * @param {any} raw
 */
export function normalizeTrack(raw) {
  const art = raw?.artwork_url || raw?.user?.avatar_url || "";
  const artworkUrl = art ? art.replace("-large.", "-t200x200.") : "";
  return {
    id: Number(raw.id),
    title: String(raw.title || "Untitled").trim(),
    artist: String(raw.user?.username || "Unknown artist").trim(),
    genre: String(raw.genre || "").trim(),
    artwork_url: artworkUrl,
    duration_ms: Number(raw.duration) || 0,
    permalink_url: String(raw.permalink_url || ""),
  };
}
