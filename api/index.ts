import type { IncomingMessage, ServerResponse } from 'http';
import app from '../server.ts';

/**
 * Vercel Serverless Function entrypoint wrapping the single VirIntern Express app.
 * Routes `/api/*` via vercel.json rewrites without duplicating route handlers.
 */
export default function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    return (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
  } catch (err: any) {
    console.error('[Vercel][api/index] Unhandled invocation error:', {
      message: err?.message || 'Unknown invocation error',
    });
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error: err?.message || 'Serverless function invocation failed.',
        })
      );
    }
  }
}
