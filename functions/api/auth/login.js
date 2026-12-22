import { COOKIE_STATE, cookieFlags, jsonResponse, signValue } from "../../_lib/auth.js";

export async function onRequestGet({ request, env }) {
  if (!env.GITHUB_CLIENT_ID || !env.SESSION_SECRET) {
    return jsonResponse(
      { error: "GitHub OAuth is not configured on this deployment." },
      500
    );
  }

  const origin = new URL(request.url).origin;
  const redirectUri = `${origin}/api/auth/callback`;
  const state = crypto.randomUUID();
  const signedState = await signValue(state, env.SESSION_SECRET);

  const authUrl = new URL("https://github.com/login/oauth/authorize");
  authUrl.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", "public_repo");
  authUrl.searchParams.set("state", state);

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      "Set-Cookie": `${COOKIE_STATE}=${encodeURIComponent(signedState)}; ${cookieFlags(request, 600)}`,
      "Cache-Control": "no-store",
    },
  });
}
