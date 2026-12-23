import { jsonResponse } from "../../_lib/auth.js";
import { getForumSession, requireDb } from "../../_lib/forum.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const session = await getForumSession(request, env);
  if (!session) {
    return jsonResponse({ user: null });
  }

  const missingDb = requireDb(env);
  if (missingDb) return jsonResponse({ user: { id: session.uid, username: session.username, karma: 1 } });

  const row = await env.FORUM_DB.prepare(
    "SELECT id, username, karma, role FROM users WHERE id = ? LIMIT 1"
  )
    .bind(session.uid)
    .first();

  if (!row) {
    return jsonResponse({ user: null });
  }

  return jsonResponse({ user: row });
}
