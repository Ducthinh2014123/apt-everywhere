import { encryptPayload, jsonResponse } from "../../_lib/auth.js";
import {
  formatBanMessage,
  readJsonBody,
  requireDb,
  setForumCookie,
  timingSafeEqual,
  verifyPassword,
} from "../../_lib/forum.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;
  if (!env.SESSION_SECRET) {
    return jsonResponse({ error: "SESSION_SECRET is not configured." }, 500);
  }

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: "Invalid JSON body." }, 400);

  const username = (body.username || "").trim();
  const password = body.password || "";

  if (!username || typeof password !== "string" || !password) {
    return jsonResponse({ error: "Username and password are required." }, 400);
  }

  const row = await env.FORUM_DB.prepare(
    "SELECT id, username, password_hash, password_salt, karma, role, must_reset_password, banned_until, ban_reason FROM users WHERE username = ? LIMIT 1"
  )
    .bind(username)
    .first();

  if (!row) {
    return jsonResponse({ error: "Invalid username or password." }, 401);
  }

  const ok = await verifyPassword(password, row.password_salt, row.password_hash);
  if (!ok) {
    return jsonResponse({ error: "Invalid username or password." }, 401);
  }

  const now = Math.floor(Date.now() / 1000);
  if (row.banned_until === -1 || (row.banned_until && row.banned_until > now)) {
    return jsonResponse(
      {
        error: formatBanMessage(row.banned_until, row.ban_reason),
        ban: {
          username: row.username,
          reason: row.ban_reason || "",
          banned_until: row.banned_until,
        },
      },
      403
    );
  }

  if (row.role === "reserved") {
    return jsonResponse({ error: "This system account is disabled." }, 403);
  }
  if ((row.role === "co-owner" || row.role === "example") && env.ADMIN_SHA256) {
    const provided = typeof body.admin_sha256 === "string" ? body.admin_sha256.trim().toLowerCase() : "";
    const expected = env.ADMIN_SHA256.trim().toLowerCase();
    if (!provided) {
      return jsonResponse(
        { error: "Co-owner account requires your SHA-256 verification key.", requiresSha256: true },
        403
      );
    }
    if (!timingSafeEqual(provided, expected)) {
      return jsonResponse(
        { error: "Invalid SHA-256 verification key.", requiresSha256: true },
        401
      );
    }
  }

  if (row.must_reset_password) {
    const resetToken = await encryptPayload(
      {
        uid: row.id,
        username: row.username,
        purpose: "pwd_reset",
        exp: Date.now() + 10 * 60 * 1000,
      },
      env.SESSION_SECRET
    );
    return jsonResponse({ requiresPasswordReset: true, reset_token: resetToken }, 200);
  }

  const user = {
    id: row.id,
    username: row.username,
    karma: row.karma,
    role: row.role || "member",
  };

  const cookie = await setForumCookie(request, env, user);
  return jsonResponse({ user }, 200, { "Set-Cookie": cookie });
}
