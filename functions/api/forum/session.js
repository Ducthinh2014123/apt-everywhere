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
    "SELECT id, username, karma, role, banned_until, ban_reason FROM users WHERE id = ? LIMIT 1"
  )
    .bind(session.uid)
    .first();

  if (!row) {
    return jsonResponse({ user: null });
  }

  const now = Math.floor(Date.now() / 1000);
  if (row.banned_until === -1 || (row.banned_until && row.banned_until > now)) {
    return jsonResponse({
      user: null,
      ban: {
        username: row.username,
        reason: row.ban_reason || "",
        banned_until: row.banned_until,
      },
    });
  }

  const warning = await env.FORUM_DB.prepare(
    "SELECT id, reason, created_at FROM warnings WHERE user_id = ? AND acknowledged = 0 ORDER BY created_at DESC LIMIT 1"
  )
    .bind(row.id)
    .first();

  return jsonResponse({
    user: { id: row.id, username: row.username, karma: row.karma, role: row.role },
    warning: warning || null,
  });
}
