import { jsonResponse } from "../../_lib/auth.js";
import { fetchWithTimeout } from "../../_lib/soundcloud.js";

function isAllowedSoundCloudCdn(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    const allowedSuffixes = [
      "sndcdn.com",
      "soundcloud.com",
      "soundcloud.cloud",
      "akamaized.net",
      "cloudfront.net",
      "fastly.net",
    ];
    return allowedSuffixes.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

export async function onRequestGet({ request }) {
  try {
    const url = new URL(request.url);
    const target = url.searchParams.get("u") || "";
    if (!isAllowedSoundCloudCdn(target)) {
      return jsonResponse({ error: "Invalid segment URL" }, 400);
    }

    const reqHeaders = {};
    const range = request.headers.get("Range");
    if (range) {
      reqHeaders.Range = range;
    }

    const segRes = await fetchWithTimeout(target, { headers: reqHeaders }, 15000);
    if (!segRes.ok && segRes.status !== 206) {
      return jsonResponse({ error: `Segment failed (${segRes.status})` }, 502);
    }

    const headers = new Headers();
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const v = segRes.headers.get(h);
      if (v) headers.set(h, v);
    }
    headers.set("cache-control", "private, max-age=300");

    return new Response(segRes.body, {
      status: segRes.status,
      headers,
    });
  } catch (err) {
    return jsonResponse({ error: err?.message || "Segment proxy error" }, 502);
  }
}
