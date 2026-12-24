import { jsonResponse } from "../../_lib/auth.js";
import { getActiveUser, getForumSession, readJsonBody, requireDb } from "../../_lib/forum.js";

const VALID_CATEGORIES = new Set(["story", "ask", "show", "tell", "jobs"]);

export async function onRequestGet(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const url = new URL(request.url);
  const tab = (url.searchParams.get("tab") || "top").toLowerCase();
  const search = (url.searchParams.get("q") || "").trim();
  const showDead = url.searchParams.get("showdead") === "1";
  const session = await getForumSession(request, env);
  const uid = session ? session.uid : 0;
  const now = Math.floor(Date.now() / 1000);

  let query = `
    SELECT p.id, p.category, p.title, p.url, p.text, p.points, p.comment_count,
           p.pinned, p.locked, p.status, p.flag_count, p.vouch_count, p.created_at,
           u.username AS author, u.role AS author_role,
           EXISTS(SELECT 1 FROM votes v WHERE v.post_id = p.id AND v.user_id = ?) AS voted,
           EXISTS(SELECT 1 FROM favorites f WHERE f.post_id = p.id AND f.user_id = ?) AS favorited,
           EXISTS(SELECT 1 FROM flags fl WHERE fl.target_type = 'post' AND fl.target_id = p.id AND fl.user_id = ?) AS flagged,
           EXISTS(SELECT 1 FROM vouches vc WHERE vc.post_id = p.id AND vc.user_id = ?) AS vouched
    FROM posts p
    JOIN users u ON u.id = p.user_id
  `;
  const params = [uid, uid, uid, uid];
  const where = [];

  if (!showDead) {
    where.push("p.status = 'active'");
  }
  if (uid > 0 && tab !== "favorites") {
    where.push("NOT EXISTS(SELECT 1 FROM hidden_posts h WHERE h.post_id = p.id AND h.user_id = ?)");
    params.push(uid);
  }

  if (tab === "ask" || tab === "show" || tab === "tell" || tab === "jobs") {
    where.push("p.category = ?");
    params.push(tab);
  } else if (tab === "past") {
    where.push("p.created_at < ?");
    params.push(now - 86400);
  } else if (tab === "noobstories") {
    where.push("u.karma <= 5");
  } else if (tab === "threads") {
    if (!session) {
      return jsonResponse({ posts: [], requiresAuth: true });
    }
    where.push("(p.user_id = ? OR EXISTS(SELECT 1 FROM comments c WHERE c.post_id = p.id AND c.user_id = ?))");
    params.push(uid, uid);
  } else if (tab === "favorites") {
    if (!session) {
      return jsonResponse({ posts: [], requiresAuth: true });
    }
    where.push("EXISTS(SELECT 1 FROM favorites f WHERE f.post_id = p.id AND f.user_id = ?)");
    params.push(uid);
  }

  if (search) {
    where.push("(p.title LIKE ? OR COALESCE(p.text, '') LIKE ?)");
    const pat = `%${search}%`;
    params.push(pat, pat);
  }

  if (where.length) {
    query += " WHERE " + where.join(" AND ");
  }

  if (tab === "top") {
    query += " ORDER BY p.pinned DESC, (p.points * 1000000.0) / (((? - p.created_at) / 3600.0 + 2.0) * ((? - p.created_at) / 3600.0 + 2.0)) DESC LIMIT 60";
    params.push(now, now);
  } else if (tab === "best" || tab === "past") {
    query += " ORDER BY p.pinned DESC, p.points DESC, p.created_at DESC LIMIT 60";
  } else if (tab === "active") {
    query += " ORDER BY p.pinned DESC, p.comment_count DESC, p.created_at DESC LIMIT 60";
  } else {
    query += " ORDER BY p.pinned DESC, p.created_at DESC LIMIT 60";
  }

  const { results } = await env.FORUM_DB.prepare(query).bind(...params).all();
  return jsonResponse({ posts: results || [] });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const missingDb = requireDb(env);
  if (missingDb) return missingDb;

  const session = await getForumSession(request, env);
  if (!session) {
    return jsonResponse({ error: "Please log in to submit a post." }, 401);
  }
  const active = await getActiveUser(env, session.uid);
  if (active.error) return active.error;

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: "Invalid JSON body." }, 400);

  let title = (body.title || "").trim();
  const postUrl = (body.url || "").trim();
  const text = (body.text || "").trim();
  let category = (body.category || "story").toLowerCase();

  if (!VALID_CATEGORIES.has(category)) {
    return jsonResponse({ error: "Invalid post category." }, 400);
  }
  if (title.length < 4 || title.length > 160) {
    return jsonResponse({ error: "Title must be between 4 and 160 characters." }, 400);
  }
  if (postUrl) {
    try {
      const parsed = new URL(postUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return jsonResponse({ error: "URL must start with http:// or https://." }, 400);
      }
    } catch {
      return jsonResponse({ error: "Please enter a valid URL." }, 400);
    }
  }
  if (!postUrl && !text) {
    return jsonResponse({ error: "Provide either a URL or text." }, 400);
  }
  if (text.length > 8000) {
    return jsonResponse({ error: "Text cannot exceed 8000 characters." }, 400);
  }

  if (category === "story") {
    const lower = title.toLowerCase();
    if (lower.startsWith("ask ")) category = "ask";
    else if (lower.startsWith("show ")) category = "show";
    else if (lower.startsWith("tell ")) category = "tell";
  }

  const now = Math.floor(Date.now() / 1000);
  const res = await env.FORUM_DB.prepare(
    "INSERT INTO posts (user_id, category, title, url, text, points, comment_count, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)"
  )
    .bind(session.uid, category, title, postUrl || null, text || null, now)
    .run();

  const postId = res.meta.last_row_id;
  await env.FORUM_DB.prepare(
    "INSERT OR IGNORE INTO votes (user_id, post_id, created_at) VALUES (?, ?, ?)"
  )
    .bind(session.uid, postId, now)
    .run();

  return jsonResponse({ id: postId }, 201);
}
