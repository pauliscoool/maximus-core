const port = Number(Deno.env.get("PORT") ?? 3000);

// Change these first: add a path and what it should answer.
async function handle(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);

  if (pathname === "/") {
    const page = await Deno.readTextFile("index.html");
    return new Response(page, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
  if (pathname === "/api/id") {
    return Response.json({ id: crypto.randomUUID() });
  }
  return new Response("Not found", { status: 404 });
}

Deno.serve({
  port,
  hostname: "127.0.0.1",
  onListen: () => console.log(`Listening on http://localhost:${port}`),
}, handle);
