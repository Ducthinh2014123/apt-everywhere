import { jsonResponse } from "../../_lib/auth.js";
import { getActiveUser, getForumSession, readJsonBody, requireDb } from "../../_lib/forum.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const session = await getForumSession(request, env);
  if (!session) {
    return jsonResponse({ error: "Please log in to vote." }, 401);
  }
  const active = await getActiveUser(env, session.uid);
  if (active.error) return active.error;

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: "Invalid JSON body." }, 400);

  const postId = Number(body.post_id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return jsonResponse({ error: "Invalid post id." }, 400);
  }

  const post = await env.FORUM_DB.prepare("SELECT id, user_id FROM posts WHERE id = ? LIMIT 1")
    .bind(postId)
    .first();
  if (!post) {
    return jsonResponse({ error: "Post not found." }, 404);
  }

  const existing = await env.FORUM_DB.prepare(
    "SELECT 1 FROM votes WHERE user_id = ? AND post_id = ? LIMIT 1"
  )
    .bind(session.uid, postId)
    .first();

  if (existing) {
    return jsonResponse({ ok: true, alreadyVoted: true });
  }

  const now = Math.floor(Date.now() / 1000);
  await env.FORUM_DB.prepare(
    "INSERT INTO votes (user_id, post_id, created_at) VALUES (?, ?, ?)"
  )
    .bind(session.uid, postId, now)
    .run();

  await env.FORUM_DB.prepare("UPDATE posts SET points = points + 1 WHERE id = ?")
    .bind(postId)
    .run();

  if (post.user_id !== session.uid) {
    await env.FORUM_DB.prepare("UPDATE users SET karma = karma + 1 WHERE id = ?")
      .bind(post.user_id)
      .run();
  }

  return jsonResponse({ ok: true, alreadyVoted: false });
}
