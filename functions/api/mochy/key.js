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
    target.searchParams.set("action", "key");
    target.searchParams.set("id", id);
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
      return jsonResponse({ error: `Mochy key lookup failed (${res.status})` }, 502);
    }

    const data = await res.json();
    return jsonResponse(data, 200, { "Cache-Control": "private, max-age=120" });
  } catch (err) {
    return jsonResponse({ error: err?.message || "Mochy key error" }, 502);
  }
}
