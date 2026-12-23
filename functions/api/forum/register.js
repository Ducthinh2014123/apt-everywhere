import { jsonResponse } from "../../_lib/auth.js";
import {
  hashPassword,
  readJsonBody,
  requireDb,
  setForumCookie,
  validateEmail,
  validateUsername,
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
  const email = (body.email || "").trim().toLowerCase();
  const password = body.password || "";

  if (!validateUsername(username)) {
    return jsonResponse(
      { error: "Username must be 3-24 characters (letters, numbers, _ or -)." },
      400
    );
  }
  if (!validateEmail(email)) {
    return jsonResponse({ error: "Please enter a valid email address." }, 400);
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    return jsonResponse({ error: "Password must be between 8 and 128 characters." }, 400);
  }

  const existing = await env.FORUM_DB.prepare(
    "SELECT id FROM users WHERE username = ? OR email = ? LIMIT 1"
  )
    .bind(username, email)
    .first();

  if (existing) {
    return jsonResponse({ error: "Username or email is already registered." }, 409);
  }

  const { salt, hash } = await hashPassword(password);
  const now = Math.floor(Date.now() / 1000);

  const result = await env.FORUM_DB.prepare(
    "INSERT INTO users (username, email, password_hash, password_salt, karma, role, created_at) VALUES (?, ?, ?, ?, 1, 'member', ?)"
  )
    .bind(username, email, hash, salt, now)
    .run();

  const user = {
    id: result.meta.last_row_id,
    username,
    karma: 1,
    role: "member",
  };

  const cookie = await setForumCookie(request, env, user);
  return jsonResponse({ user }, 201, { "Set-Cookie": cookie });
}
