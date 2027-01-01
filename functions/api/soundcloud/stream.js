import { jsonResponse } from "../../_lib/auth.js";
import { scFetch } from "../../_lib/soundcloud.js";

function resolveM3u8Urls(m3u8Text, baseUrl) {
  return m3u8Text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_, uri) => {
          try {
            return `URI="${new URL(uri, baseUrl).toString()}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        return new URL(trimmed, baseUrl).toString();
      } catch {
        return line;
      }
    })
    .join("\n");
}

export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const id = (url.searchParams.get("id") || "").trim();
    const infoOnly = url.searchParams.get("info") === "1";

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
    const hlsUrl =
      streams?.hls_aac_160_url ||
      streams?.hls_aac_96_url ||
      streams?.hls_mp3_128_url ||
      null;
    const mp3Url = streams?.http_mp3_128_url || streams?.preview_mp3_128_url || null;

    const isHls = Boolean(hlsUrl);
    const streamUrl = hlsUrl || mp3Url;

    if (!streamUrl) {
      return jsonResponse({ error: "No playable stream for this track" }, 404);
    }

    if (infoOnly) {
      return jsonResponse(
        {
          type: isHls ? "hls" : "mp3",
          url: `/api/soundcloud/stream?id=${encodeURIComponent(id)}`,
        },
        200,
        { "Cache-Control": "private, max-age=120" }
      );
    }

    if (isHls) {
      const m3u8Res = await scFetch(env, streamUrl, {
        headers: { Accept: "application/vnd.apple.mpegurl, */*" },
      });
      if (!m3u8Res.ok) {
        return jsonResponse({ error: `HLS manifest failed (${m3u8Res.status})` }, 502);
      }
      const rawText = await m3u8Res.text();
      const resolvedText = resolveM3u8Urls(rawText, m3u8Res.url || streamUrl);
      return new Response(resolvedText, {
        status: 200,
        headers: {
          "content-type": "application/vnd.apple.mpegurl; charset=utf-8",
          "cache-control": "private, max-age=120",
        },
      });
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
      { error: status === 503 ? "SoundCloud API is not configured" : err?.message || "Stream error" },
      status
    );
  }
}
