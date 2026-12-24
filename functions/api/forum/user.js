import { jsonResponse } from "../../_lib/auth.js";
import { getActiveUser, getForumSession, readJsonBody, requireDb } from "../../_lib/forum.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const url = new URL(request.url);
  if (url.searchParams.get("leaders") === "1") {
    const { results: leaders } = await env.FORUM_DB.prepare(
      `SELECT username, karma, role, created_at
       FROM users
       WHERE banned_until IS NULL OR banned_until != -1
       ORDER BY karma DESC, created_at ASC
       LIMIT 50`
    ).all();
    return jsonResponse({ leaders: leaders || [] });
  }

  const username = (url.searchParams.get("username") || "").trim();
  if (!username) {
    return jsonResponse({ error: "Username is required." }, 400);
  }

  const profile = await env.FORUM_DB.prepare(
    "SELECT id, username, karma, role, about, created_at FROM users WHERE username = ? LIMIT 1"
  )
    .bind(username)
    .first();

  if (!profile) {
    return jsonResponse({ error: "User not found." }, 404);
  }

  const { results: posts } = await env.FORUM_DB.prepare(
    `SELECT id, category, title, url, points, comment_count, status, created_at
     FROM posts
     WHERE user_id = ? AND status = 'active'
     ORDER BY created_at DESC
     LIMIT 30`
  )
    .bind(profile.id)
    .all();

  const { results: comments } = await env.FORUM_DB.prepare(
    `SELECT c.id, c.post_id, c.text, c.created_at, p.title AS post_title
     FROM comments c
     JOIN posts p ON p.id = c.post_id
     WHERE c.user_id = ?
     ORDER BY c.created_at DESC
     LIMIT 30`
  )
    .bind(profile.id)
    .all();

  return jsonResponse({
    profile: {
      username: profile.username,
      karma: profile.karma,
      role: profile.role,
      about: profile.about || "",
      created_at: profile.created_at,
    },
    posts: posts || [],
    comments: comments || [],
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const session = await getForumSession(request, env);
  if (!session) {
    return jsonResponse({ error: "Authentication required." }, 401);
  }
  const active = await getActiveUser(env, session.uid);
  if (active.error) return active.error;

  const body = await readJsonBody(request);
  if (!body || typeof body.about !== "string") {
    return jsonResponse({ error: "Invalid profile payload." }, 400);
  }

  const about = body.about.trim().slice(0, 1000);
  await env.FORUM_DB.prepare("UPDATE users SET about = ? WHERE id = ?")
    .bind(about || null, session.uid)
    .run();

  return jsonResponse({ ok: true, about });
}
