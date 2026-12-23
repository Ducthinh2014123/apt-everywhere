import { jsonResponse } from "../../_lib/auth.js";
import { readJsonBody, requireCoOwner, requireDb } from "../../_lib/forum.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const auth = await requireCoOwner(request, env);
  if (auth.error) return auth.error;

  const now = Math.floor(Date.now() / 1000);
  const { results } = await env.FORUM_DB.prepare(
    `SELECT id, username, email, role, banned_until, ban_reason
     FROM users
     WHERE banned_until = -1 OR banned_until > ?
     ORDER BY banned_until DESC`
  )
    .bind(now)
    .all();

  return jsonResponse({ bans: results || [] });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const auth = await requireCoOwner(request, env);
  if (auth.error) return auth.error;

  const body = await readJsonBody(request);
  if (!body || typeof body.action !== "string") {
    return jsonResponse({ error: "Invalid moderation payload." }, 400);
  }

  const action = body.action;

  if (action === "pin" || action === "unpin") {
    const postId = Number(body.post_id);
    if (!Number.isInteger(postId) || postId <= 0) {
      return jsonResponse({ error: "Invalid post id." }, 400);
    }
    const pinned = action === "pin" ? 1 : 0;
    await env.FORUM_DB.prepare("UPDATE posts SET pinned = ? WHERE id = ?")
      .bind(pinned, postId)
      .run();
    return jsonResponse({ ok: true, pinned: Boolean(pinned) });
  }

  if (action === "lock" || action === "unlock") {
    const postId = Number(body.post_id);
    if (!Number.isInteger(postId) || postId <= 0) {
      return jsonResponse({ error: "Invalid post id." }, 400);
    }
    const locked = action === "lock" ? 1 : 0;
    await env.FORUM_DB.prepare("UPDATE posts SET locked = ? WHERE id = ?")
      .bind(locked, postId)
      .run();
    return jsonResponse({ ok: true, locked: Boolean(locked) });
  }

  if (action === "delete_post") {
    const postId = Number(body.post_id);
    if (!Number.isInteger(postId) || postId <= 0) {
      return jsonResponse({ error: "Invalid post id." }, 400);
    }
    await env.FORUM_DB.prepare("DELETE FROM posts WHERE id = ?").bind(postId).run();
    return jsonResponse({ ok: true });
  }

  if (action === "delete_comment") {
    const commentId = Number(body.comment_id);
    if (!Number.isInteger(commentId) || commentId <= 0) {
      return jsonResponse({ error: "Invalid comment id." }, 400);
    }
    const row = await env.FORUM_DB.prepare("SELECT post_id FROM comments WHERE id = ? LIMIT 1")
      .bind(commentId)
      .first();
    if (!row) {
      return jsonResponse({ error: "Comment not found." }, 404);
    }
    await env.FORUM_DB.prepare("DELETE FROM comments WHERE id = ?").bind(commentId).run();
    await env.FORUM_DB.prepare(
      "UPDATE posts SET comment_count = (SELECT COUNT(*) FROM comments WHERE post_id = ?) WHERE id = ?"
    )
      .bind(row.post_id, row.post_id)
      .run();
    return jsonResponse({ ok: true });
  }

  if (action === "ban") {
    const targetUsername = (body.username || "").trim();
    const reason = (body.reason || "").trim().slice(0, 240);
    const permanent = Boolean(body.permanent);
    const days = Number(body.days);

    if (!targetUsername) {
      return jsonResponse({ error: "Username is required." }, 400);
    }

    const target = await env.FORUM_DB.prepare(
      "SELECT id, username, role FROM users WHERE username = ? LIMIT 1"
    )
      .bind(targetUsername)
      .first();

    if (!target) {
      return jsonResponse({ error: "User not found." }, 404);
    }
    if (target.role === "co-owner" || target.id === auth.user.id) {
      return jsonResponse({ error: "Cannot ban a co-owner account." }, 400);
    }

    let bannedUntil;
    if (permanent || days === Infinity || (Number.isFinite(days) && days > 36500)) {
      bannedUntil = -1;
    } else {
      if (!Number.isFinite(days) || days <= 0) {
        return jsonResponse({ error: "Custom ban duration must be greater than 0 days." }, 400);
      }
      bannedUntil = Math.floor(Date.now() / 1000) + Math.round(days * 86400);
    }

    await env.FORUM_DB.prepare(
      "UPDATE users SET banned_until = ?, ban_reason = ? WHERE id = ?"
    )
      .bind(bannedUntil, reason || null, target.id)
      .run();

    return jsonResponse({ ok: true, username: target.username, banned_until: bannedUntil });
  }

  if (action === "unban") {
    const targetUsername = (body.username || "").trim();
    if (!targetUsername) {
      return jsonResponse({ error: "Username is required." }, 400);
    }
    await env.FORUM_DB.prepare(
      "UPDATE users SET banned_until = NULL, ban_reason = NULL WHERE username = ?"
    )
      .bind(targetUsername)
      .run();
    return jsonResponse({ ok: true, username: targetUsername });
  }

  return jsonResponse({ error: "Unknown moderation action." }, 400);
}
