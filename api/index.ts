import type { IncomingMessage, ServerResponse } from 'http';
import app from '../server.ts';

/**
 * Vercel Serverless Function entrypoint wrapping the single VirIntern Express app.
 * Routes `/api/*` via vercel.json rewrites without duplicating route handlers.
 */
export default function handler(req: IncomingMessage, res: ServerResponse) {
  return (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
}
