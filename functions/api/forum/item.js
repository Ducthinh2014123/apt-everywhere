import { jsonResponse } from "../../_lib/auth.js";
import { getActiveUser, getForumSession, readJsonBody, requireDb } from "../../_lib/forum.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const url = new URL(request.url);
  const id = Number(url.searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return jsonResponse({ error: "Invalid item id." }, 400);
  }

  const session = await getForumSession(request, env);
  const uid = session ? session.uid : 0;

  const post = await env.FORUM_DB.prepare(`
    SELECT p.id, p.category, p.title, p.url, p.text, p.points, p.comment_count, p.pinned, p.locked, p.created_at,
           u.username AS author, u.role AS author_role,
           EXISTS(SELECT 1 FROM votes v WHERE v.post_id = p.id AND v.user_id = ?) AS voted
    FROM posts p
    JOIN users u ON u.id = p.user_id
    WHERE p.id = ?
    LIMIT 1
  `)
    .bind(uid, id)
    .first();

  if (!post) {
    return jsonResponse({ error: "Post not found." }, 404);
  }

  const { results } = await env.FORUM_DB.prepare(`
    SELECT c.id, c.post_id, c.parent_id, c.text, c.created_at, u.username AS author, u.role AS author_role
    FROM comments c
    JOIN users u ON u.id = c.user_id
    WHERE c.post_id = ?
    ORDER BY c.created_at ASC
  `)
    .bind(id)
    .all();

  return jsonResponse({ post, comments: results || [] });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const session = await getForumSession(request, env);
  if (!session) {
    return jsonResponse({ error: "Please log in to comment." }, 401);
  }
  const active = await getActiveUser(env, session.uid);
  if (active.error) return active.error;

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: "Invalid JSON body." }, 400);

  const postId = Number(body.post_id);
  const parentId = body.parent_id ? Number(body.parent_id) : null;
  const text = (body.text || "").trim();

  if (!Number.isInteger(postId) || postId <= 0) {
    return jsonResponse({ error: "Invalid post id." }, 400);
  }
  if (parentId !== null && (!Number.isInteger(parentId) || parentId <= 0)) {
    return jsonResponse({ error: "Invalid parent comment id." }, 400);
  }
  if (text.length < 1 || text.length > 4000) {
    return jsonResponse({ error: "Comment must be between 1 and 4000 characters." }, 400);
  }

  const postRow = await env.FORUM_DB.prepare("SELECT id, locked FROM posts WHERE id = ? LIMIT 1")
    .bind(postId)
    .first();
  if (!postRow) {
    return jsonResponse({ error: "Post not found." }, 404);
  }
  if (postRow.locked && active.user.role !== "co-owner") {
    return jsonResponse({ error: "Comments are locked on this post." }, 403);
  }

  const now = Math.floor(Date.now() / 1000);
  const res = await env.FORUM_DB.prepare(
    "INSERT INTO comments (post_id, parent_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(postId, parentId, session.uid, text, now)
    .run();

  await env.FORUM_DB.prepare(
    "UPDATE posts SET comment_count = comment_count + 1 WHERE id = ?"
  )
    .bind(postId)
    .run();

  return jsonResponse(
    {
      comment: {
        id: res.meta.last_row_id,
        post_id: postId,
        parent_id: parentId,
        text,
        created_at: now,
        author: session.username,
      },
    },
    201
  );
}
