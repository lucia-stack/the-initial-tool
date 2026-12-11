// API / MCP access: one shared secret in API_TOKEN.
// Send it as "Authorization: Bearer <token>", or as ?token=<token> for MCP clients that can only take a URL.
export function checkApiToken(req: Request): boolean {
  const expected = process.env.API_TOKEN;
  if (!expected || expected.length < 16) return false;
  const header = req.headers.get('authorization') || '';
  const given = header.startsWith('Bearer ') ? header.slice(7) : new URL(req.url).searchParams.get('token') || '';
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
