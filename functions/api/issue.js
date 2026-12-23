import { getSession, jsonResponse } from "../_lib/auth.js";
import { githubRequest, UPSTREAM_OWNER, UPSTREAM_REPO } from "../_lib/github.js";

const VALID_CATEGORIES = new Map([
  ["bug", "Bug report"],
  ["feature", "Feature request"],
  ["question", "Question / Support"],
  ["mapping", "Mapping contribution"],
  ["backend", "Backend support"],
  ["docs", "Documentation"],
  ["ci", "CI & Automation"],
  ["web", "Website & UI"],
]);

export async function onRequestPost({ request, env }) {
  const session = await getSession(request, env);
  if (!session) {
    return jsonResponse({ error: "Authentication required. Sign in with GitHub first." }, 401);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON request body." }, 400);
  }

  const title = typeof payload?.title === "string" ? payload.title.trim() : "";
  const body = typeof payload?.body === "string" ? payload.body.trim() : "";
  const categoryKey = typeof payload?.category === "string" ? payload.category.trim().toLowerCase() : "bug";
  const categoryLabel = VALID_CATEGORIES.get(categoryKey);

  if (!title || title.length > 200) {
    return jsonResponse({ error: "Title must be between 1 and 200 characters." }, 400);
  }
  if (!body || body.length > 20000) {
    return jsonResponse({ error: "Description must be between 1 and 20,000 characters." }, 400);
  }
  if (!categoryLabel) {
    return jsonResponse({ error: "Invalid issue category." }, 400);
  }

  const formattedBody = `**Category:** ${categoryLabel}\n\n${body}`;

  const ghRes = await githubRequest(
    `/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}/issues`,
    session.access_token,
    {
      method: "POST",
      body: {
        title,
        body: formattedBody,
      },
    }
  );

  if (!ghRes.ok || !ghRes.data?.html_url) {
    return jsonResponse(
      { error: ghRes.data?.message || `GitHub API returned status ${ghRes.status}.` },
      ghRes.status >= 400 ? ghRes.status : 502
    );
  }

  return jsonResponse(
    {
      url: ghRes.data.html_url,
      number: ghRes.data.number,
    },
    201
  );
}
