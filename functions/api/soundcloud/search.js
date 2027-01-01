import { jsonResponse } from "../../_lib/auth.js";
import { normalizeTrack, scFetch } from "../../_lib/soundcloud.js";

const DEFAULT_QUERY = "lofi chill";

export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const rawQuery = (url.searchParams.get("q") || "").trim().slice(0, 100);
    const query = rawQuery || DEFAULT_QUERY;

    const apiPath = `/tracks?q=${encodeURIComponent(query)}&access=playable&limit=12`;
    const res = await scFetch(env, apiPath, {
      headers: { Accept: "application/json" },
    });

    if (!res.ok) {
      return jsonResponse({ error: `SoundCloud search failed (${res.status})` }, 502);
    }

    const payload = await res.json();
    const list = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.collection)
        ? payload.collection
        : [];

    const tracks = list
      .filter((t) => t && t.id && t.access !== "blocked" && t.access !== "preview" && t.streamable !== false)
      .slice(0, 10)
      .map(normalizeTrack);

    return jsonResponse(
      { query, tracks },
      200,
      { "Cache-Control": "public, max-age=120" }
    );
  } catch (err) {
    const status = err?.status || 500;
    return jsonResponse(
      {
        error:
          status === 503
            ? "SoundCloud API is not configured"
            : err?.message || "Search error",
      },
      status
    );
  }
}
