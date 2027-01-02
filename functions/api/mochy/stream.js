import { jsonResponse } from "../../_lib/auth.js";
import { fetchWithTimeout } from "../../_lib/soundcloud.js";

const MOCHY_API = "https://mochy-music.cc.cd/apiv1/api";

export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const id = (url.searchParams.get("id") || "").trim();
    if (!/^[A-Za-z0-9_-]{6,32}$/.test(id)) {
      return jsonResponse({ error: "Invalid video id" }, 400);
    }

    const apiKey = String(env?.MOCHY_API_KEY || "").trim();
    const target = new URL(MOCHY_API);
    target.searchParams.set("action", "stream");
    target.searchParams.set("id", id);
    if (apiKey) {
      target.searchParams.set("key", apiKey);
    }

    const reqHeaders = {
      "User-Agent": "apt-everywhere/1.0 (+https://apt-everywhere.cc.cd)",
    };
    const range = request.headers.get("Range");
    if (range) {
      reqHeaders.Range = range;
    }

    const audioRes = await fetchWithTimeout(target.toString(), { headers: reqHeaders }, 15000);
    if (!audioRes.ok && audioRes.status !== 206) {
      return jsonResponse({ error: `Mochy stream failed (${audioRes.status})` }, 502);
    }

    const headers = new Headers();
    for (const h of [
      "content-type",
      "content-length",
      "content-range",
      "accept-ranges",
      "x-mochy-mime",
    ]) {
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
    return jsonResponse({ error: err?.message || "Mochy stream error" }, 502);
  }
}
