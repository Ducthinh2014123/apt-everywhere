import { jsonResponse } from "../../_lib/auth.js";
import { hashPassword, readJsonBody, requireCoOwner, requireDb, verifyPassword } from "../../_lib/forum.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const auth = await requireCoOwner(request, env);
  if (auth.error) return auth.error;

  const now = Math.floor(Date.now() / 1000);
  const { results: bans } = await env.FORUM_DB.prepare(
    `SELECT id, username, email, role, banned_until, ban_reason
     FROM users
     WHERE banned_until = -1 OR banned_until > ?
     ORDER BY banned_until DESC`
  )
    .bind(now)
    .all();

  const { results: flaggedPosts } = await env.FORUM_DB.prepare(
    `SELECT p.id, p.title, p.status, p.flag_count, p.vouch_count, u.username AS author
     FROM posts p
     JOIN users u ON u.id = p.user_id
     WHERE p.flag_count > 0 OR p.status = 'dead'
     ORDER BY p.flag_count DESC, p.created_at DESC
     LIMIT 40`
  ).all();

  const { results: flaggedComments } = await env.FORUM_DB.prepare(
    `SELECT f.target_id AS id, COUNT(*) AS flag_count, c.post_id, c.text, u.username AS author
     FROM flags f
     JOIN comments c ON c.id = f.target_id
     JOIN users u ON u.id = c.user_id
     WHERE f.target_type = 'comment'
     GROUP BY f.target_id
     ORDER BY flag_count DESC
     LIMIT 40`
  ).all();

  const { results: warnings } = await env.FORUM_DB.prepare(
    `SELECT w.id, w.reason, w.acknowledged, w.created_at, u.username
     FROM warnings w
     JOIN users u ON u.id = w.user_id
     ORDER BY w.created_at DESC
     LIMIT 30`
  ).all();

  return jsonResponse({
    bans: bans || [],
    flaggedPosts: flaggedPosts || [],
    flaggedComments: flaggedComments || [],
    warnings: warnings || [],
  });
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
    if (target.role === "co-owner" || target.role === "example" || target.role === "reserved" || target.id === auth.user.id) {
      return jsonResponse({ error: "Cannot ban a protected account." }, 400);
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

  if (action === "warn") {
    const targetUsername = (body.username || "").trim();
    const reason = (body.reason || "").trim().slice(0, 400);
    if (!targetUsername || !reason) {
      return jsonResponse({ error: "Username and warning reason are required." }, 400);
    }
    const target = await env.FORUM_DB.prepare(
      "SELECT id, username, role FROM users WHERE username = ? LIMIT 1"
    )
      .bind(targetUsername)
      .first();
    if (!target) {
      return jsonResponse({ error: "User not found." }, 404);
    }
    if (target.role === "co-owner" || target.role === "example" || target.role === "reserved") {
      return jsonResponse({ error: "Cannot warn a protected account." }, 400);
    }
    const now = Math.floor(Date.now() / 1000);
    await env.FORUM_DB.prepare(
      "INSERT INTO warnings (user_id, issued_by, reason, acknowledged, created_at) VALUES (?, ?, ?, 0, ?)"
    )
      .bind(target.id, auth.user.id, reason, now)
      .run();
    return jsonResponse({ ok: true, username: target.username });
  }

  if (action === "restore_post") {
    const postId = Number(body.post_id);
    if (!Number.isInteger(postId) || postId <= 0) {
      return jsonResponse({ error: "Invalid post id." }, 400);
    }
    await env.FORUM_DB.prepare("UPDATE posts SET status = 'active' WHERE id = ?")
      .bind(postId)
      .run();
    return jsonResponse({ ok: true });
  }

  if (action === "dismiss_flags") {
    const targetType = body.target_type === "comment" ? "comment" : "post";
    const targetId = Number(body.target_id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return jsonResponse({ error: "Invalid target id." }, 400);
    }
    await env.FORUM_DB.prepare("DELETE FROM flags WHERE target_type = ? AND target_id = ?")
      .bind(targetType, targetId)
      .run();
    if (targetType === "post") {
      await env.FORUM_DB.prepare("UPDATE posts SET flag_count = 0, status = 'active' WHERE id = ?")
        .bind(targetId)
        .run();
    }
    return jsonResponse({ ok: true });
  }

  if (action === "verify_recovery") {
    const targetUsername = (body.username || "").trim();
    const recoveryCode = (body.recovery_code || "").trim().toLowerCase();
    const securityAnswer = (body.security_answer || "").trim().toLowerCase();
    if (!targetUsername) {
      return jsonResponse({ error: "Username is required." }, 400);
    }

    const target = await env.FORUM_DB.prepare(
      "SELECT id, username, email, role, recovery_hash, recovery_salt, security_question, security_answer_hash, security_answer_salt FROM users WHERE username = ? LIMIT 1"
    )
      .bind(targetUsername)
      .first();

    if (!target) {
      return jsonResponse({ error: "User not found." }, 404);
    }
    if (target.role === "co-owner" || target.role === "example" || target.role === "reserved") {
      return jsonResponse({ error: "Cannot recover a protected account." }, 400);
    }

    let matched = null;
    if (recoveryCode) {
      if (!target.recovery_hash || !target.recovery_salt) {
        return jsonResponse({ error: "This account has no SHA-256 recovery key on file." }, 400);
      }
      matched = await verifyPassword(recoveryCode, target.recovery_salt, target.recovery_hash);
    }

    let securityAnswerMatched = null;
    if (securityAnswer) {
      if (!target.security_answer_hash || !target.security_answer_salt) {
        securityAnswerMatched = false;
      } else {
        securityAnswerMatched = await verifyPassword(
          securityAnswer,
          target.security_answer_salt,
          target.security_answer_hash
        );
      }
    }

    const { results: hiddenPosts } = await env.FORUM_DB.prepare(
      "SELECT p.title FROM hidden_posts h JOIN posts p ON p.id = h.post_id WHERE h.user_id = ? ORDER BY h.created_at DESC LIMIT 10"
    )
      .bind(target.id)
      .all();

    const { results: upvotedPosts } = await env.FORUM_DB.prepare(
      "SELECT p.title FROM votes v JOIN posts p ON p.id = v.post_id WHERE v.user_id = ? ORDER BY v.created_at DESC LIMIT 10"
    )
      .bind(target.id)
      .all();

    const { results: favoritedPosts } = await env.FORUM_DB.prepare(
      "SELECT p.title FROM favorites f JOIN posts p ON p.id = f.post_id WHERE f.user_id = ? ORDER BY f.created_at DESC LIMIT 10"
    )
      .bind(target.id)
      .all();

    return jsonResponse({
      ok: true,
      username: target.username,
      email: target.email,
      has_recovery_key: Boolean(target.recovery_hash),
      matched,
      security_question: target.security_question || "",
      security_answer_matched: securityAnswerMatched,
      hidden_posts: (hiddenPosts || []).map((r) => r.title),
      upvoted_posts: (upvotedPosts || []).map((r) => r.title),
      favorited_posts: (favoritedPosts || []).map((r) => r.title),
    });
  }

  if (action === "issue_temp_password") {
    const targetUsername = (body.username || "").trim();
    const recoveryCode = (body.recovery_code || "").trim().toLowerCase();
    if (!targetUsername) {
      return jsonResponse({ error: "Username is required." }, 400);
    }

    const target = await env.FORUM_DB.prepare(
      "SELECT id, username, role, recovery_hash, recovery_salt FROM users WHERE username = ? LIMIT 1"
    )
      .bind(targetUsername)
      .first();

    if (!target) {
      return jsonResponse({ error: "User not found." }, 404);
    }
    if (target.role === "co-owner" || target.role === "example" || target.role === "reserved") {
      return jsonResponse({ error: "Cannot issue one-time password for a protected account." }, 400);
    }

    if (recoveryCode) {
      if (!target.recovery_hash || !target.recovery_salt) {
        return jsonResponse({ error: "This account has no SHA-256 recovery key on file." }, 400);
      }
      const matched = await verifyPassword(recoveryCode, target.recovery_salt, target.recovery_hash);
      if (!matched) {
        return jsonResponse({ error: "Recovery SHA-256 key does not match this user." }, 400);
      }
    }

    const bytes = crypto.getRandomValues(new Uint8Array(10));
    const tempPassword = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const { salt, hash } = await hashPassword(tempPassword);

    const rawRec = crypto.getRandomValues(new Uint8Array(32));
    const recDigest = new Uint8Array(await crypto.subtle.digest("SHA-256", rawRec));
    const newRecoveryCode = Array.from(recDigest, (b) => b.toString(16).padStart(2, "0")).join("");
    const { salt: newRecSalt, hash: newRecHash } = await hashPassword(newRecoveryCode);

    await env.FORUM_DB.prepare(
      "UPDATE users SET password_hash = ?, password_salt = ?, recovery_hash = ?, recovery_salt = ?, must_reset_password = 1 WHERE id = ?"
    )
      .bind(hash, salt, newRecHash, newRecSalt, target.id)
      .run();

    return jsonResponse({
      ok: true,
      username: target.username,
      temp_password: tempPassword,
      new_recovery_code: newRecoveryCode,
    });
  }

  return jsonResponse({ error: "Unknown moderation action." }, 400);
}
