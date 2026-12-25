import { jsonResponse } from "../../_lib/auth.js";
import { readJsonBody, requireDb, timingSafeEqual, verifyPassword } from "../../_lib/forum.js";

function normalizeList(val) {
  if (val === null || val === undefined) return [];
  if (Array.isArray(val)) {
    return val.map((v) => String(v || "").trim().toLowerCase()).filter(Boolean);
  }
  const s = String(val).trim().toLowerCase();
  return s ? [s] : [];
}

async function checkPostTitles(db, sql, userId, val) {
  const wanted = normalizeList(val);
  if (!wanted.length) return "not_provided";
  const { results } = await db.prepare(sql).bind(userId).all();
  const actual = new Set((results || []).map((r) => String(r.title || "").trim().toLowerCase()));
  let matched = 0;
  for (const w of wanted) {
    if (actual.has(w)) matched += 1;
  }
  return matched > 0 ? `match (${matched}/${wanted.length})` : `mismatch (0/${wanted.length})`;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  if (!env.RECOVERY_BOT_SECRET) {
    return jsonResponse({ error: "RECOVERY_BOT_SECRET is not configured." }, 503);
  }

  const providedSecret = request.headers.get("X-Recovery-Bot-Secret") || "";
  if (!providedSecret || !timingSafeEqual(providedSecret, env.RECOVERY_BOT_SECRET)) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  const body = await readJsonBody(request);
  if (!body || typeof body.username !== "string") {
    return jsonResponse({ error: "Invalid JSON payload." }, 400);
  }

  const username = body.username.trim();
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const sha256 = typeof body.sha256 === "string" ? body.sha256.trim().toLowerCase() : "";
  const favAnswer = typeof body.favourite_answer === "string" ? body.favourite_answer.trim().toLowerCase() : "";

  const user = await env.FORUM_DB.prepare(
    `SELECT id, username, email, role, karma, recovery_hash, recovery_salt,
            security_question, security_answer_hash, security_answer_salt
     FROM users WHERE username = ? LIMIT 1`
  )
    .bind(username)
    .first();

  if (!user) {
    return jsonResponse({ found: false });
  }

  if (user.role === "co-owner" || user.role === "example" || user.role === "reserved") {
    return jsonResponse({ found: true, role: user.role, blocked: true });
  }

  const emailMatch = Boolean(email && user.email.toLowerCase() === email);

  let sha256Status = "not_provided";
  if (sha256) {
    if (!user.recovery_hash || !user.recovery_salt) {
      sha256Status = "not_set";
    } else {
      sha256Status = (await verifyPassword(sha256, user.recovery_salt, user.recovery_hash))
        ? "match"
        : "mismatch";
    }
  }

  let favAnswerStatus = "not_provided";
  if (favAnswer) {
    if (!user.security_answer_hash || !user.security_answer_salt) {
      favAnswerStatus = "not_set";
    } else {
      favAnswerStatus = (await verifyPassword(favAnswer, user.security_answer_salt, user.security_answer_hash))
        ? "match"
        : "mismatch";
    }
  }

  const favPostsStatus = await checkPostTitles(
    env.FORUM_DB,
    "SELECT p.title FROM favorites f JOIN posts p ON p.id = f.post_id WHERE f.user_id = ?",
    user.id,
    body.favourite_posts
  );
  const upvotedStatus = await checkPostTitles(
    env.FORUM_DB,
    "SELECT p.title FROM votes v JOIN posts p ON p.id = v.post_id WHERE v.user_id = ?",
    user.id,
    body.upvoted
  );
  const hiddenStatus = await checkPostTitles(
    env.FORUM_DB,
    "SELECT p.title FROM hidden_posts h JOIN posts p ON p.id = h.post_id WHERE h.user_id = ?",
    user.id,
    body.hidden
  );

  return jsonResponse({
    found: true,
    role: user.role || "member",
    karma: user.karma,
    email_match: emailMatch,
    sha256_status: sha256Status,
    favourite_answer_status: favAnswerStatus,
    favourite_posts_status: favPostsStatus,
    upvoted_status: upvotedStatus,
    hidden_status: hiddenStatus,
  });
}
