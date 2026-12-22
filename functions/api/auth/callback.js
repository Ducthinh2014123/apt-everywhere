import {
  COOKIE_SESSION,
  COOKIE_STATE,
  cookieFlags,
  encryptPayload,
  jsonResponse,
  parseCookies,
  verifySignedValue,
} from "../../_lib/auth.js";
import { githubRequest } from "../../_lib/github.js";

export async function onRequestGet({ request, env }) {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.SESSION_SECRET) {
    return jsonResponse(
      { error: "GitHub OAuth environment variables are missing." },
      500
    );
  }

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthErr = url.searchParams.get("error");

  if (oauthErr) {
    return Response.redirect(`${url.origin}/#contribute?auth_error=${encodeURIComponent(oauthErr)}`, 302);
  }

  const cookies = parseCookies(request);
  const expectedState = await verifySignedValue(cookies[COOKIE_STATE], env.SESSION_SECRET);
  if (!code || !state || !expectedState || state !== expectedState) {
    return jsonResponse({ error: "Invalid or expired OAuth state." }, 400);
  }

  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "apt-everywhere-portal",
    },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: `${url.origin}/api/auth/callback`,
    }),
  });

  const tokenData = await tokenRes.json().catch(() => null);
  if (!tokenRes.ok || !tokenData || !tokenData.access_token) {
    return jsonResponse(
      { error: tokenData?.error_description || "Failed to exchange GitHub OAuth code." },
      400
    );
  }

  const userRes = await githubRequest("/user", tokenData.access_token);
  if (!userRes.ok || !userRes.data?.login) {
    return jsonResponse({ error: "Failed to fetch authenticated GitHub user." }, 502);
  }

  const sessionToken = await encryptPayload(
    {
      access_token: tokenData.access_token,
      login: userRes.data.login,
      avatar_url: userRes.data.avatar_url || "",
      exp: Date.now() + 24 * 60 * 60 * 1000,
    },
    env.SESSION_SECRET
  );

  const headers = new Headers();
  headers.set("Location", `${url.origin}/#contribute`);
  headers.set("Cache-Control", "no-store");
  headers.append(
    "Set-Cookie",
    `${COOKIE_SESSION}=${encodeURIComponent(sessionToken)}; ${cookieFlags(request, 86400)}`
  );
  headers.append("Set-Cookie", `${COOKIE_STATE}=; ${cookieFlags(request, 0)}`);

  return new Response(null, { status: 302, headers });
}
