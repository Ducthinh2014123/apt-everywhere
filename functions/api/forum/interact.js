import { jsonResponse } from "../../_lib/auth.js";
import { getActiveUser, getForumSession, readJsonBody, requireDb } from "../../_lib/forum.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const session = await getForumSession(request, env);
  if (!session) {
    return jsonResponse({ error: "Please log in first." }, 401);
  }
  const active = await getActiveUser(env, session.uid);
  if (active.error) return active.error;

  const body = await readJsonBody(request);
  if (!body || typeof body.action !== "string") {
    return jsonResponse({ error: "Invalid request." }, 400);
  }

  const action = body.action;
  const now = Math.floor(Date.now() / 1000);

  if (action === "favorite" || action === "unfavorite") {
    const postId = Number(body.post_id);
    if (!Number.isInteger(postId) || postId <= 0) {
      return jsonResponse({ error: "Invalid post id." }, 400);
    }
    if (action === "favorite") {
      await env.FORUM_DB.prepare(
        "INSERT OR IGNORE INTO favorites (user_id, post_id, created_at) VALUES (?, ?, ?)"
      )
        .bind(session.uid, postId, now)
        .run();
    } else {
      await env.FORUM_DB.prepare("DELETE FROM favorites WHERE user_id = ? AND post_id = ?")
        .bind(session.uid, postId)
        .run();
    }
    return jsonResponse({ ok: true });
  }

  if (action === "hide" || action === "unhide") {
    const postId = Number(body.post_id);
    if (!Number.isInteger(postId) || postId <= 0) {
      return jsonResponse({ error: "Invalid post id." }, 400);
    }
    if (action === "hide") {
      await env.FORUM_DB.prepare(
        "INSERT OR IGNORE INTO hidden_posts (user_id, post_id, created_at) VALUES (?, ?, ?)"
      )
        .bind(session.uid, postId, now)
        .run();
    } else {
      await env.FORUM_DB.prepare("DELETE FROM hidden_posts WHERE user_id = ? AND post_id = ?")
        .bind(session.uid, postId)
        .run();
    }
    return jsonResponse({ ok: true });
  }

  if (action === "flag") {
    const targetType = body.target_type === "comment" ? "comment" : "post";
    const targetId = Number(body.target_id);
    const reason = (body.reason || "").trim().slice(0, 240);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return jsonResponse({ error: "Invalid target id." }, 400);
    }

    const existing = await env.FORUM_DB.prepare(
      "SELECT 1 FROM flags WHERE user_id = ? AND target_type = ? AND target_id = ? LIMIT 1"
    )
      .bind(session.uid, targetType, targetId)
      .first();

    if (existing) {
      return jsonResponse({ ok: true, alreadyFlagged: true });
    }

    await env.FORUM_DB.prepare(
      "INSERT INTO flags (user_id, target_type, target_id, reason, created_at) VALUES (?, ?, ?, ?, ?)"
    )
      .bind(session.uid, targetType, targetId, reason || null, now)
      .run();

    if (targetType === "post") {
      await env.FORUM_DB.prepare("UPDATE posts SET flag_count = flag_count + 1 WHERE id = ?")
        .bind(targetId)
        .run();
      await env.FORUM_DB.prepare(
        "UPDATE posts SET status = 'dead' WHERE id = ? AND flag_count >= 3 AND vouch_count < 2"
      )
        .bind(targetId)
        .run();
    }

    return jsonResponse({ ok: true });
  }

  if (action === "vouch") {
    const postId = Number(body.post_id);
    if (!Number.isInteger(postId) || postId <= 0) {
      return jsonResponse({ error: "Invalid post id." }, 400);
    }

    const existing = await env.FORUM_DB.prepare(
      "SELECT 1 FROM vouches WHERE user_id = ? AND post_id = ? LIMIT 1"
    )
      .bind(session.uid, postId)
      .first();

    if (existing) {
      return jsonResponse({ ok: true, alreadyVouched: true });
    }

    await env.FORUM_DB.prepare(
      "INSERT INTO vouches (user_id, post_id, created_at) VALUES (?, ?, ?)"
    )
      .bind(session.uid, postId, now)
      .run();

    await env.FORUM_DB.prepare("UPDATE posts SET vouch_count = vouch_count + 1 WHERE id = ?")
      .bind(postId)
      .run();

    if (active.user.role === "co-owner") {
      await env.FORUM_DB.prepare("UPDATE posts SET status = 'active' WHERE id = ?")
        .bind(postId)
        .run();
    } else {
      await env.FORUM_DB.prepare(
        "UPDATE posts SET status = 'active' WHERE id = ? AND vouch_count >= 2"
      )
        .bind(postId)
        .run();
    }

    return jsonResponse({ ok: true });
  }

  if (action === "ack_warning") {
    const warningId = Number(body.warning_id);
    if (!Number.isInteger(warningId) || warningId <= 0) {
      return jsonResponse({ error: "Invalid warning id." }, 400);
    }
    await env.FORUM_DB.prepare(
      "UPDATE warnings SET acknowledged = 1 WHERE id = ? AND user_id = ?"
    )
      .bind(warningId, session.uid)
      .run();
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: "Unknown action." }, 400);
}
