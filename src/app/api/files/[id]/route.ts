import { api } from '@/server/api';
import { readFileFor } from '@/server/files';

export const dynamic = 'force-dynamic';

/** Streams a file the person is allowed to open. ?download=1 saves it instead of showing it. */
export const GET = api<{ id: string }>(async ({ req, actor, params }) => {
  const file = await readFileFor(actor, params.id);
  const viewable = file.contentType === 'application/pdf' || file.contentType.startsWith('image/');
  const disposition = req.nextUrl.searchParams.get('download') || !viewable ? 'attachment' : 'inline';
  const headers: Record<string, string> = {
    'Content-Type': file.contentType,
    'Content-Length': String(file.data.length),
    'Content-Disposition': `${disposition}; filename="${file.name.replace(/[^\w.\- ()]/g, '_')}"`,
    'Cache-Control': 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  };
  // Uploaded files never run scripts in our origin. (Chrome's PDF viewer refuses a sandbox CSP, and PDFs are type-checked on upload.)
  if (file.contentType !== 'application/pdf') headers['Content-Security-Policy'] = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'";
  return new Response(new Uint8Array(file.data), { headers });
});
