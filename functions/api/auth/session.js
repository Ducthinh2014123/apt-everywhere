import { getSession, jsonResponse } from "../../_lib/auth.js";

export async function onRequestGet({ request, env }) {
  const session = await getSession(request, env);
  if (!session) {
    return jsonResponse({ authenticated: false, user: null }, 200);
  }
  return jsonResponse({
    authenticated: true,
    user: {
      login: session.login,
      avatar_url: session.avatar_url,
    },
  });
}
