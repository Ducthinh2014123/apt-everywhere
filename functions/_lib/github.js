export const UPSTREAM_OWNER = "Ducthinh2014123";
export const UPSTREAM_REPO = "apt-everywhere";
export const UPSTREAM_BASE = "main";

const ALLOWED_EXTENSIONS = new Set([
  "json",
  "rs",
  "py",
  "toml",
  "md",
  "txt",
  "nix",
  "spec",
  "yml",
  "yaml",
  "patch",
  "diff",
]);

const ALLOWED_EXACT_NAMES = new Set(["Cargo.toml", "flake.nix", "LICENSE", "README.md"]);

export function validateRepoPath(rawPath) {
  if (typeof rawPath !== "string") return null;
  const path = rawPath.trim();
  if (!path || path.length > 180) return null;
  if (path.startsWith("/") || path.includes("..") || path.includes("\\")) return null;
  if (!/^[a-zA-Z0-9_./-]+$/.test(path)) return null;
  const segments = path.split("/");
  if (segments.some((s) => !s || s === "." || s === "..")) return null;

  const base = segments[segments.length - 1];
  if (ALLOWED_EXACT_NAMES.has(base)) return path;
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0) return null;
  const ext = base.slice(dotIdx + 1).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext) ? path : null;
}

export function utf8ToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function githubRequest(path, token, options = {}) {
  const url = path.startsWith("https://") ? path : `https://api.github.com${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  let res;
  try {
    res = await fetch(url, {
      method: options.method || "GET",
      signal: controller.signal,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "apt-everywhere-portal",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text };
  }

  return { ok: res.ok, status: res.status, data };
}
