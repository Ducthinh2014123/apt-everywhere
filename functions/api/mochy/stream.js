import { jsonResponse } from "../../_lib/auth.js";
import { fetchWithTimeout } from "../../_lib/soundcloud.js";

const MOCHY_API = "https://mochy-music.cc.cd/apiv1/api";

function decodeBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function makeCounter(baseIv, blockOffset) {
  const counter = new Uint8Array(baseIv);
  const view = new DataView(counter.buffer, counter.byteOffset, counter.byteLength);
  const cur = view.getBigUint64(8, false);
  view.setBigUint64(8, cur + blockOffset, false);
  return counter;
}

function parseRangeStart(rangeHeader) {
  if (!rangeHeader) return { start: 0, end: null, hasRange: false };
  const m = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
  if (!m) return { start: 0, end: null, hasRange: false };
  return {
    start: Number(m[1]),
    end: m[2] ? Number(m[2]) : null,
    hasRange: true,
  };
}

function createAesCtrDecryptStream(aesKey, baseIv, startByteOffset) {
  let blockOffset = BigInt(Math.floor(startByteOffset / 16));
  let skipBytes = startByteOffset % 16;
  let pending = new Uint8Array(0);

  return new TransformStream({
    async transform(chunk, controller) {
      const incoming = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      let data;
      if (pending.byteLength > 0) {
        data = new Uint8Array(pending.byteLength + incoming.byteLength);
        data.set(pending, 0);
        data.set(incoming, pending.byteLength);
      } else {
        data = incoming;
      }

      const alignedLen = data.byteLength - (data.byteLength % 16);
      if (alignedLen === 0) {
        pending = data;
        return;
      }

      const toDecrypt = data.subarray(0, alignedLen);
      pending = data.subarray(alignedLen);

      const counter = makeCounter(baseIv, blockOffset);
      const plainBuf = await crypto.subtle.decrypt(
        { name: "AES-CTR", counter, length: 64 },
        aesKey,
        toDecrypt
      );
      blockOffset += BigInt(alignedLen / 16);

      let out = new Uint8Array(plainBuf);
      if (skipBytes > 0) {
        out = out.subarray(skipBytes);
        skipBytes = 0;
      }
      if (out.byteLength > 0) {
        controller.enqueue(out);
      }
    },
    async flush(controller) {
      if (pending.byteLength === 0) return;
      const counter = makeCounter(baseIv, blockOffset);
      const plainBuf = await crypto.subtle.decrypt(
        { name: "AES-CTR", counter, length: 64 },
        aesKey,
        pending
      );
      let out = new Uint8Array(plainBuf);
      if (skipBytes > 0) {
        out = out.subarray(skipBytes);
        skipBytes = 0;
      }
      if (out.byteLength > 0) {
        controller.enqueue(out);
      }
    },
  });
}

export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const id = (url.searchParams.get("id") || "").trim();
    if (!/^[A-Za-z0-9_-]{6,32}$/.test(id)) {
      return jsonResponse({ error: "Invalid video id" }, 400);
    }

    const apiKey = String(env?.MOCHY_API_KEY || "").trim();
    const commonHeaders = {
      "User-Agent": "apt-everywhere/1.0 (+https://apt-everywhere.cc.cd)",
    };

    const keyUrl = new URL(MOCHY_API);
    keyUrl.searchParams.set("action", "key");
    keyUrl.searchParams.set("id", id);
    if (apiKey) keyUrl.searchParams.set("key", apiKey);

    const streamUrl = new URL(MOCHY_API);
    streamUrl.searchParams.set("action", "stream");
    streamUrl.searchParams.set("id", id);
    if (apiKey) streamUrl.searchParams.set("key", apiKey);

    const { start, end, hasRange } = parseRangeStart(request.headers.get("Range"));
    const skip = start % 16;
    const alignedStart = start - skip;

    const reqHeaders = { ...commonHeaders };
    if (hasRange) {
      reqHeaders.Range = end !== null ? `bytes=${alignedStart}-${end}` : `bytes=${alignedStart}-`;
    }

    const [keyRes, audioRes] = await Promise.all([
      fetchWithTimeout(keyUrl.toString(), { headers: { ...commonHeaders, Accept: "application/json" } }, 10000),
      fetchWithTimeout(streamUrl.toString(), { headers: reqHeaders }, 15000),
    ]);

    if (!audioRes.ok && audioRes.status !== 206) {
      return jsonResponse({ error: `Mochy stream failed (${audioRes.status})` }, 502);
    }

    let keyData = null;
    if (keyRes.ok) {
      try {
        keyData = await keyRes.json();
      } catch {
        keyData = null;
      }
    }

    const headers = new Headers();
    const mime =
      audioRes.headers.get("x-mochy-mime") ||
      audioRes.headers.get("content-type") ||
      "audio/mp4";
    headers.set("content-type", mime === "application/octet-stream" ? "audio/mp4" : mime);
    headers.set("accept-ranges", "bytes");
    headers.set("cache-control", "private, max-age=300");

    const upstreamRange = audioRes.headers.get("content-range");
    if (upstreamRange && hasRange) {
      const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(upstreamRange.trim());
      if (m) {
        const upEnd = Number(m[2]);
        const total = m[3];
        headers.set("content-range", `bytes ${start}-${upEnd}/${total}`);
        headers.set("content-length", String(upEnd - start + 1));
      }
    } else if (!hasRange) {
      const len = audioRes.headers.get("content-length");
      if (len) headers.set("content-length", len);
    }

    if (keyData?.key && keyData?.iv && audioRes.body) {
      const aesKey = await crypto.subtle.importKey(
        "raw",
        decodeBase64(keyData.key),
        { name: "AES-CTR" },
        false,
        ["decrypt"]
      );
      const baseIv = decodeBase64(keyData.iv);
      const decryptedBody = audioRes.body.pipeThrough(
        createAesCtrDecryptStream(aesKey, baseIv, start)
      );
      return new Response(decryptedBody, {
        status: audioRes.status,
        headers,
      });
    }

    return new Response(audioRes.body, {
      status: audioRes.status,
      headers,
    });
  } catch (err) {
    return jsonResponse({ error: err?.message || "Mochy stream error" }, 502);
  }
}
