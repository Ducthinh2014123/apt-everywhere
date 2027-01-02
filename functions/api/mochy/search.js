import { jsonResponse } from "../../_lib/auth.js";
import { fetchWithTimeout } from "../../_lib/soundcloud.js";

const MOCHY_API = "https://mochy-music.cc.cd/apiv1/api";
const DEFAULT_QUERY = "lofi chill";

function extractVideoId(raw) {
  const id = String(raw?.id || "").trim();
  if (id.startsWith("yt-")) return id.slice(3);
  if (id) return id;
  try {
    const u = new URL(String(raw?.audioUrl || ""));
    return u.searchParams.get("id") || "";
  } catch {
    return "";
  }
}

export async function onRequestGet({ request, env }) {
  try {
    const apiKey = String(env?.MOCHY_API_KEY || "").trim();
    const url = new URL(request.url);
    const rawQuery = (url.searchParams.get("q") || "").trim().slice(0, 100);
    const query = rawQuery || DEFAULT_QUERY;

    const target = new URL(MOCHY_API);
    target.searchParams.set("action", "search");
    target.searchParams.set("q", query);
    if (apiKey) {
      target.searchParams.set("key", apiKey);
    }

    const res = await fetchWithTimeout(
      target.toString(),
      {
        headers: {
          "User-Agent": "apt-everywhere/1.0 (+https://apt-everywhere.cc.cd)",
          Accept: "application/json",
        },
      },
      10000
    );

    if (!res.ok) {
      return jsonResponse({ error: `Mochy Music search failed (${res.status})` }, 502);
    }

    const payload = await res.json();
    const list = Array.isArray(payload?.tracks) ? payload.tracks : [];
    const tracks = list
      .map((t) => {
        const videoId = extractVideoId(t);
        if (!videoId) return null;
        return {
          id: videoId,
          source: "mochy",
          title: String(t.title || "Untitled").trim(),
          artist: String(t.artist || t.album || "Unknown artist").trim(),
          artwork_url: String(t.artwork || "").trim(),
          duration_ms: Number(t.durationMs) || 0,
        };
      })
      .filter(Boolean)
      .slice(0, 10);

    return jsonResponse(
      { query, source: "mochy", tracks },
      200,
      { "Cache-Control": "public, max-age=180" }
    );
  } catch (err) {
    return jsonResponse({ error: err?.message || "Mochy search error" }, 502);
  }
}
