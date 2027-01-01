import { jsonResponse } from "../../_lib/auth.js";
import { fetchWithTimeout, scFetch } from "../../_lib/soundcloud.js";

function extractSegments(m3u8Text, baseUrl) {
  const segments = [];
  for (const rawLine of m3u8Text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    try {
      segments.push(new URL(trimmed, baseUrl).toString());
    } catch {
      // skip malformed line
    }
  }
  return segments;
}

function toProxyUrl(absUrl) {
  return `/api/soundcloud/seg?u=${encodeURIComponent(absUrl)}`;
}

function resolveM3u8Urls(m3u8Text, baseUrl) {
  return m3u8Text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_, uri) => {
          try {
            return `URI="${toProxyUrl(new URL(uri, baseUrl).toString())}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        return toProxyUrl(new URL(trimmed, baseUrl).toString());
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

    if (!hlsUrl && !mp3Url) {
      return jsonResponse({ error: "No playable stream for this track" }, 404);
    }

    if (hlsUrl) {
      const m3u8Res = await scFetch(env, hlsUrl, {
        headers: { Accept: "application/vnd.apple.mpegurl, */*" },
      });
      if (!m3u8Res.ok) {
        return jsonResponse({ error: `HLS manifest failed (${m3u8Res.status})` }, 502);
      }

      const rawText = await m3u8Res.text();
      const baseUrl = m3u8Res.url || hlsUrl;
      const segments = extractSegments(rawText, baseUrl);
      const isMp3Segments = segments.length > 0 && /\.mp3(\?|$)/i.test(segments[0]);

      if (infoOnly) {
        return jsonResponse(
          {
            type: isMp3Segments ? "mp3" : "hls",
            url: `/api/soundcloud/stream?id=${encodeURIComponent(id)}`,
          },
          200,
          { "Cache-Control": "private, max-age=120" }
        );
      }

      if (isMp3Segments) {
        let index = 0;
        const body = new ReadableStream({
          async pull(controller) {
            if (index >= segments.length) {
              controller.close();
              return;
            }
            const segUrl = segments[index++];
            const segRes = await fetchWithTimeout(segUrl, {}, 10000);
            if (!segRes.ok) {
              controller.error(new Error(`Segment ${index} failed (${segRes.status})`));
              return;
            }
            const buf = new Uint8Array(await segRes.arrayBuffer());
            controller.enqueue(buf);
          },
        });

        return new Response(body, {
          status: 200,
          headers: {
            "content-type": "audio/mpeg",
            "cache-control": "private, max-age=120",
          },
        });
      }

      const resolvedText = resolveM3u8Urls(rawText, baseUrl);
      return new Response(resolvedText, {
        status: 200,
        headers: {
          "content-type": "application/vnd.apple.mpegurl; charset=utf-8",
          "cache-control": "private, max-age=120",
        },
      });
    }

    if (infoOnly) {
      return jsonResponse(
        {
          type: "mp3",
          url: `/api/soundcloud/stream?id=${encodeURIComponent(id)}`,
        },
        200,
        { "Cache-Control": "private, max-age=120" }
      );
    }

    const reqHeaders = {};
    const range = request.headers.get("Range");
    if (range) {
      reqHeaders.Range = range;
    }

    const audioRes = await scFetch(env, mp3Url, { headers: reqHeaders }, 15000);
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
