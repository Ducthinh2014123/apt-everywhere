import { getSession, jsonResponse } from "../_lib/auth.js";
import {
  githubRequest,
  UPSTREAM_BASE,
  UPSTREAM_OWNER,
  UPSTREAM_REPO,
  utf8ToBase64,
  validateRepoPath,
} from "../_lib/github.js";

const MAX_CONTENT_BYTES = 256 * 1024;

const VALID_PR_CATEGORIES = new Map([
  ["mapping", "Mapping contribution"],
  ["backend", "Backend support"],
  ["docs", "Documentation"],
  ["ci", "CI & Automation"],
  ["web", "Website & UI"],
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeBranchSlug(title) {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `contrib/${slug || "update"}-${Date.now().toString(36)}`;
}

async function waitForForkBranch(owner, token) {
  for (let i = 0; i < 4; i += 1) {
    const refRes = await githubRequest(
      `/repos/${owner}/${UPSTREAM_REPO}/git/ref/heads/${UPSTREAM_BASE}`,
      token
    );
    if (refRes.ok && refRes.data?.object?.sha) {
      return refRes.data.object.sha;
    }
    await sleep(500);
  }
  return null;
}

export async function onRequestPost({ request, env }) {
  try {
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
    const filepath = validateRepoPath(payload?.filepath);
    const content = typeof payload?.content === "string" ? payload.content : "";
    const categoryKey =
      typeof payload?.category === "string" ? payload.category.trim().toLowerCase() : "";
    const categoryLabel = VALID_PR_CATEGORIES.get(categoryKey);

    if (!title || title.length > 200) {
      return jsonResponse({ error: "PR title must be between 1 and 200 characters." }, 400);
    }
    if (body.length > 20000) {
      return jsonResponse({ error: "PR description exceeds 20,000 characters." }, 400);
    }
    if (!filepath) {
      return jsonResponse(
        { error: "Invalid target file path or unsupported file extension." },
        400
      );
    }
    if (!content.trim()) {
      return jsonResponse({ error: "Contribution file content cannot be empty." }, 400);
    }
    const byteLen = new TextEncoder().encode(content).length;
    if (byteLen > MAX_CONTENT_BYTES) {
      return jsonResponse(
        { error: `File exceeds the ${MAX_CONTENT_BYTES / 1024} KB upload limit.` },
        413
      );
    }

    const isUpstreamOwner = session.login.toLowerCase() === UPSTREAM_OWNER.toLowerCase();
    let targetOwner = isUpstreamOwner ? UPSTREAM_OWNER : session.login;
    let baseSha = null;

    if (isUpstreamOwner) {
      const upstreamRef = await githubRequest(
        `/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}/git/ref/heads/${UPSTREAM_BASE}`,
        session.access_token
      );
      if (!upstreamRef.ok || !upstreamRef.data?.object?.sha) {
        return jsonResponse(
          { error: upstreamRef.data?.message || "Failed to read upstream main branch." },
          502
        );
      }
      baseSha = upstreamRef.data.object.sha;
    } else {
      const [upstreamRef, forkRef] = await Promise.all([
        githubRequest(
          `/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}/git/ref/heads/${UPSTREAM_BASE}`,
          session.access_token
        ),
        githubRequest(
          `/repos/${targetOwner}/${UPSTREAM_REPO}/git/ref/heads/${UPSTREAM_BASE}`,
          session.access_token
        ),
      ]);

      const upstreamSha = upstreamRef.ok ? upstreamRef.data?.object?.sha : null;
      if (forkRef.ok && forkRef.data?.object?.sha) {
        baseSha = forkRef.data.object.sha;
        if (upstreamSha && baseSha !== upstreamSha) {
          const syncRes = await githubRequest(
            `/repos/${targetOwner}/${UPSTREAM_REPO}/merge-upstream`,
            session.access_token,
            {
              method: "POST",
              body: { branch: UPSTREAM_BASE },
            }
          );
          if (syncRes.ok) {
            baseSha = upstreamSha;
          }
        }
      } else {
        const forkRes = await githubRequest(
          `/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}/forks`,
          session.access_token,
          {
            method: "POST",
            body: { default_branch_only: true },
          }
        );
        if (!forkRes.ok) {
          return jsonResponse(
            { error: forkRes.data?.message || "Failed to create or locate fork." },
            forkRes.status >= 400 ? forkRes.status : 502
          );
        }
        targetOwner = forkRes.data?.owner?.login || session.login;
        baseSha = await waitForForkBranch(targetOwner, session.access_token);
        if (!baseSha) {
          return jsonResponse(
            {
              error:
                "Your fork is being initialized on GitHub. Wait 5-10 seconds and click Submit again.",
            },
            503
          );
        }
      }
    }

    const branchName = makeBranchSlug(title);
    const createRefRes = await githubRequest(
      `/repos/${targetOwner}/${UPSTREAM_REPO}/git/refs`,
      session.access_token,
      {
        method: "POST",
        body: {
          ref: `refs/heads/${branchName}`,
          sha: baseSha,
        },
      }
    );
    if (!createRefRes.ok) {
      return jsonResponse(
        { error: createRefRes.data?.message || "Failed to create branch on fork." },
        createRefRes.status >= 400 ? createRefRes.status : 502
      );
    }

    const encodedPath = filepath.split("/").map(encodeURIComponent).join("/");
    const existingRes = await githubRequest(
      `/repos/${targetOwner}/${UPSTREAM_REPO}/contents/${encodedPath}?ref=${encodeURIComponent(branchName)}`,
      session.access_token
    );
    const existingSha = existingRes.ok && existingRes.data?.sha ? existingRes.data.sha : undefined;

    const commitBody = {
      message: title,
      content: utf8ToBase64(content),
      branch: branchName,
      ...(existingSha ? { sha: existingSha } : {}),
    };

    const putRes = await githubRequest(
      `/repos/${targetOwner}/${UPSTREAM_REPO}/contents/${encodedPath}`,
      session.access_token,
      {
        method: "PUT",
        body: commitBody,
      }
    );
    if (!putRes.ok) {
      return jsonResponse(
        { error: putRes.data?.message || `Failed to commit ${filepath}.` },
        putRes.status >= 400 ? putRes.status : 502
      );
    }

    const headRef = isUpstreamOwner ? branchName : `${targetOwner}:${branchName}`;
    const prBodyBase = body || `Updates \`${filepath}\`.`;
    const prBody = categoryLabel ? `**Category:** ${categoryLabel}\n\n${prBodyBase}` : prBodyBase;
    const prRes = await githubRequest(
      `/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}/pulls`,
      session.access_token,
      {
        method: "POST",
        body: {
          title,
          body: prBody,
          head: headRef,
          base: UPSTREAM_BASE,
        },
      }
    );

    if (!prRes.ok || !prRes.data?.html_url) {
      return jsonResponse(
        { error: prRes.data?.message || "Failed to open pull request on GitHub." },
        prRes.status >= 400 ? prRes.status : 502
      );
    }

    return jsonResponse(
      {
        url: prRes.data.html_url,
        number: prRes.data.number,
      },
      201
    );
  } catch (err) {
    return jsonResponse(
      { error: `Upstream GitHub request timed out or failed: ${err?.message || "unknown error"}` },
      504
    );
  }
}
