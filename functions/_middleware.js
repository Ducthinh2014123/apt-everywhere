export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.hostname.startsWith("forum.") && url.pathname === "/") {
    return context.env.ASSETS.fetch(new URL("/forum.html", url));
  }
  return context.next();
}
