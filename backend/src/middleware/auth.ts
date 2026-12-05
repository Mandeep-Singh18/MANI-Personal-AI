import type { FastifyReply, FastifyRequest } from 'fastify';
import { isSupabaseConfigured } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';

export interface AuthenticatedUser {
  id: string;
  email?: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthenticatedUser;
  }
}

/**
 * Verifies the Supabase JWT from the Authorization: Bearer <token> header
 * and attaches `request.user` for downstream route handlers.
 */
export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!isSupabaseConfigured()) {
    return reply.code(503).send({
      error: 'Auth service not configured',
      message: 'Set SUPABASE_URL and SUPABASE_SECRET_KEY in backend/.env.',
    });
  }

  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return reply.code(401).send({
      error: 'Unauthorized',
      message: 'Missing or invalid Authorization Bearer token.',
    });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return reply.code(401).send({
      error: 'Unauthorized',
      message: 'Empty Bearer token.',
    });
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.auth.getUser(token);

  if (error || !data.user) {
    return reply.code(401).send({
      error: 'Unauthorized',
      message: 'Invalid or expired token.',
    });
  }

  request.user = {
    id: data.user.id,
    email: data.user.email,
  };
}
