import { jsonResponse } from "../../_lib/auth.js";
import { clearForumCookie } from "../../_lib/forum.js";

export async function onRequestPost(context) {
  return jsonResponse({ ok: true }, 200, {
    "Set-Cookie": clearForumCookie(context.request),
  });
}
