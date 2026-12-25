import { jsonResponse } from "../../_lib/auth.js";
import {
  hashPassword,
  readJsonBody,
  requireDb,
  setForumCookie,
  validateEmail,
  validateUsername,
} from "../../_lib/forum.js";

const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "root", "system", "support", "mod", "moderator",
  "staff", "official", "security", "apteverywhere", "owner", "coowner",
  "noreply", "donotreply", "postmaster", "webmaster", "hostmaster", "bot",
  "test", "example", "help", "info", "abuse", "dmca", "privacy", "terms",
  "null", "undefined", "anonymous", "guest", "team", "developer", "dev",
  "login", "logout", "register", "signup", "signin", "settings", "profile",
  "account", "dashboard", "api", "static", "assets", "search", "explore",
  "home", "index", "about", "contact", "faq", "docs", "blog", "status",
  "changelog", "robots", "sitemap", "superadmin", "superuser", "sysadmin",
  "maintainer", "founder", "ceo", "billing", "finance", "legal", "compliance",
  "trust", "safety", "verify", "verified", "mailer", "email", "nan", "none",
  "nil", "true", "false", "self", "you", "all", "everyone", "here", "global",
  "public", "private", "internal", "default", "deleted", "banned", "suspended",
  "unknown", "user", "users", "apt", "apf", "zenne", "zennenoitu", "noitu",
  "forum", "community", "announce", "announcements", "news", "updates",
  "feedback", "bug", "bugs", "report", "reports",
]);

function isReservedUsername(username) {
  const lower = username.trim().toLowerCase();
  const compact = lower.replace(/[-_]/g, "");
  return RESERVED_USERNAMES.has(lower) || RESERVED_USERNAMES.has(compact);
}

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
  const securityQuestion = (body.security_question || "").trim();
  const securityAnswer = (body.security_answer || "").trim().toLowerCase();

  if (!validateUsername(username)) {
    return jsonResponse(
      { error: "Username must be 3-24 characters (letters, numbers, _ or -)." },
      400
    );
  }
  if (isReservedUsername(username)) {
    return jsonResponse({ error: "This username is reserved." }, 400);
  }
  if (!validateEmail(email)) {
    return jsonResponse({ error: "Please enter a valid email address." }, 400);
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    return jsonResponse({ error: "Password must be between 8 and 128 characters." }, 400);
  }
  if (securityQuestion.length < 3 || securityQuestion.length > 120) {
    return jsonResponse({ error: "Security question must be between 3 and 120 characters." }, 400);
  }
  if (securityAnswer.length < 2 || securityAnswer.length > 120) {
    return jsonResponse({ error: "Security answer must be between 2 and 120 characters." }, 400);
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
  const rawRecovery = crypto.getRandomValues(new Uint8Array(32));
  const recoveryDigest = new Uint8Array(await crypto.subtle.digest("SHA-256", rawRecovery));
  const recoveryCode = Array.from(recoveryDigest, (b) => b.toString(16).padStart(2, "0")).join("");
  const { salt: recSalt, hash: recHash } = await hashPassword(recoveryCode);
  const { salt: secSalt, hash: secHash } = await hashPassword(securityAnswer);
  const now = Math.floor(Date.now() / 1000);

  const result = await env.FORUM_DB.prepare(
    "INSERT INTO users (username, email, password_hash, password_salt, karma, role, recovery_hash, recovery_salt, security_question, security_answer_hash, security_answer_salt, must_reset_password, created_at) VALUES (?, ?, ?, ?, 1, 'member', ?, ?, ?, ?, ?, 0, ?)"
  )
    .bind(username, email, hash, salt, recHash, recSalt, securityQuestion, secHash, secSalt, now)
    .run();

  const user = {
    id: result.meta.last_row_id,
    username,
    karma: 1,
    role: "member",
  };

  const cookie = await setForumCookie(request, env, user);
  return jsonResponse({ user, recovery_code: recoveryCode }, 201, { "Set-Cookie": cookie });
}
