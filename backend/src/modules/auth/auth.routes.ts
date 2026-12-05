import type { FastifyInstance } from 'fastify';
import { getSupabaseAdmin } from '../../config/supabase.js';
import { requireAuth } from '../../middleware/auth.js';

/**
 * Registers authentication & profile inspection routes.
 */
export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/auth/me', { preHandler: requireAuth }, async (request, reply) => {
    const user = request.user!;
    const supabase = getSupabaseAdmin();

    const { data: profile, error } = await supabase
      .from('profiles')
      .select('id, full_name, preferred_language, created_at, updated_at')
      .eq('id', user.id)
      .maybeSingle();

    if (error) {
      request.log.error({ err: error }, 'Failed to fetch user profile');
      return reply.code(500).send({ error: 'Failed to load profile' });
    }

    return {
      user: {
        id: user.id,
        email: user.email ?? null,
      },
      profile: profile ?? null,
    };
  });
}
