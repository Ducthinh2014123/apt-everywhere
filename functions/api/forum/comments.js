import { jsonResponse } from "../../_lib/auth.js";
import { requireDb } from "../../_lib/forum.js";

export async function onRequestGet(context) {
  const { env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const { results } = await env.FORUM_DB.prepare(`
    SELECT c.id, c.post_id, c.text, c.created_at,
           u.username AS author, u.role AS author_role,
           p.title AS post_title
    FROM comments c
    JOIN users u ON u.id = c.user_id
    JOIN posts p ON p.id = c.post_id
    ORDER BY c.created_at DESC
    LIMIT 60
  `).all();

  return jsonResponse({ comments: results || [] });
}
