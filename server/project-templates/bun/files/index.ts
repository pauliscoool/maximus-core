// Change these first: each route is a path and what it answers.
const server = Bun.serve({
  port: process.env.PORT || 3000,
  hostname: '127.0.0.1',
  routes: {
    '/': () => new Response(Bun.file('index.html')),
    '/api/greet/:who': (request) => Response.json({ message: `Hello, ${request.params.who}!` }),
  },
  fetch: () => new Response('Not found', { status: 404 }),
});

console.log(`Listening on http://localhost:${server.port}`);
