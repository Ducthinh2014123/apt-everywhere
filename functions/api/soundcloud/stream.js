import { jsonResponse } from "../../_lib/auth.js";
import { scFetch } from "../../_lib/soundcloud.js";

export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const id = (url.searchParams.get("id") || "").trim();
    if (!/^\d{1,16}$/.test(id)) {
      return jsonResponse({ error: "Invalid track id" }, 400);
    }

    const streamsRes = await scFetch(env, `/tracks/${id}/streams`, {
      headers: { Accept: "application/json" },
    });

    if (!streamsRes.ok) {
      return jsonResponse({ error: `Stream lookup failed (${streamsRes.status})` }, 502);
    }

    const streams = await streamsRes.json();
    const streamUrl = streams?.http_mp3_128_url || streams?.preview_mp3_128_url;
    if (!streamUrl) {
      return jsonResponse({ error: "No playable MP3 stream for this track" }, 404);
    }

    const reqHeaders = {};
    const range = request.headers.get("Range");
    if (range) {
      reqHeaders.Range = range;
    }

    const audioRes = await scFetch(env, streamUrl, { headers: reqHeaders }, 15000);
    if (!audioRes.ok && audioRes.status !== 206) {
      return jsonResponse({ error: `Audio stream failed (${audioRes.status})` }, 502);
    }

    const headers = new Headers();
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const v = audioRes.headers.get(h);
      if (v) headers.set(h, v);
    }
    if (!headers.has("content-type")) {
      headers.set("content-type", "audio/mpeg");
    }
    headers.set("cache-control", "private, max-age=300");

    return new Response(audioRes.body, {
      status: audioRes.status,
      headers,
    });
  } catch (err) {
    const status = err?.status || 500;
    return jsonResponse(
      { error: status === 503 ? "SoundCloud API is not configured" : "Stream error" },
      status
    );
  }
}
