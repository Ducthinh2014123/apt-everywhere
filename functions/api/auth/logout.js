import { COOKIE_SESSION, cookieFlags, jsonResponse } from "../../_lib/auth.js";

export async function onRequestPost({ request }) {
  return jsonResponse(
    { ok: true },
    200,
    {
      "Set-Cookie": `${COOKIE_SESSION}=; ${cookieFlags(request, 0)}`,
    }
  );
}
