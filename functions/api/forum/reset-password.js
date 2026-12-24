import { decryptPayload, jsonResponse } from "../../_lib/auth.js";
import { hashPassword, readJsonBody, requireDb, setForumCookie } from "../../_lib/forum.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;
  if (!env.SESSION_SECRET) {
    return jsonResponse({ error: "SESSION_SECRET is not configured." }, 500);
  }

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: "Invalid JSON body." }, 400);

  const resetToken = typeof body.reset_token === "string" ? body.reset_token : "";
  const newPassword = typeof body.new_password === "string" ? body.new_password : "";

  if (!resetToken) {
    return jsonResponse({ error: "Reset token is required." }, 400);
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    return jsonResponse({ error: "New password must be between 8 and 128 characters." }, 400);
  }

  const tokenData = await decryptPayload(resetToken, env.SESSION_SECRET);
  if (
    !tokenData ||
    tokenData.purpose !== "pwd_reset" ||
    !tokenData.uid ||
    typeof tokenData.exp !== "number" ||
    Date.now() > tokenData.exp
  ) {
    return jsonResponse({ error: "Reset session expired. Please log in again with your one-time password." }, 401);
  }

  const row = await env.FORUM_DB.prepare(
    "SELECT id, username, karma, role, must_reset_password, banned_until FROM users WHERE id = ? LIMIT 1"
  )
    .bind(tokenData.uid)
    .first();

  if (!row || !row.must_reset_password) {
    return jsonResponse({ error: "Password reset is no longer active for this account." }, 400);
  }

  const { salt, hash } = await hashPassword(newPassword);
  await env.FORUM_DB.prepare(
    "UPDATE users SET password_hash = ?, password_salt = ?, must_reset_password = 0 WHERE id = ?"
  )
    .bind(hash, salt, row.id)
    .run();

  const user = {
    id: row.id,
    username: row.username,
    karma: row.karma,
    role: row.role || "member",
  };
  const cookie = await setForumCookie(request, env, user);
  return jsonResponse({ user }, 200, { "Set-Cookie": cookie });
}
