export const dynamic = 'force-dynamic'; // Answer fresh on every request.

export function GET() {
  const time = new Date().toLocaleTimeString('en-US');
  return Response.json({ message: `Hello from the server. It is ${time} here.` });
}
