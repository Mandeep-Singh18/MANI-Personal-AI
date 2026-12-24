import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../config/supabase.js';
import { requireAuth } from '../../middleware/auth.js';

const deleteQuerySchema = z.object({
  olderThanDays: z.coerce.number().int().min(1).max(3650).optional(),
});

/**
 * Registers user data export and bulk conversation deletion routes.
 */
export async function privacyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/privacy/export', { preHandler: requireAuth }, async (request, reply) => {
    const userId = request.user!.id;
    const supabase = getSupabaseAdmin();

    const [profileRes, memoriesRes, tasksRes, convRes, msgRes, learnRes, coachRes] =
      await Promise.all([
        supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
        supabase.from('memories').select('*').eq('user_id', userId),
        supabase.from('tasks').select('*').eq('user_id', userId),
        supabase.from('conversations').select('*').eq('user_id', userId),
        supabase.from('messages').select('*').eq('user_id', userId),
        supabase.from('learning_topics').select('*').eq('user_id', userId),
        supabase.from('coach_sessions').select('*').eq('user_id', userId),
      ]);

    const firstError = [
      profileRes.error,
      memoriesRes.error,
      tasksRes.error,
      convRes.error,
      msgRes.error,
      learnRes.error,
      coachRes.error,
    ].find(Boolean);

    if (firstError) {
      request.log.error({ err: firstError }, 'Failed to export user data');
      return reply.code(500).send({ error: 'Failed to export data' });
    }

    return {
      exportedAt: new Date().toISOString(),
      user: {
        id: userId,
        email: request.user!.email ?? null,
      },
      profile: profileRes.data ?? null,
      memories: memoriesRes.data ?? [],
      tasks: tasksRes.data ?? [],
      conversations: convRes.data ?? [],
      messages: msgRes.data ?? [],
      learning_topics: learnRes.data ?? [],
      coach_sessions: coachRes.data ?? [],
    };
  });

  app.delete('/api/privacy/conversations', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = deleteQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid query parameters' });
    }

    const userId = request.user!.id;
    const supabase = getSupabaseAdmin();

    let query = supabase.from('conversations').delete().eq('user_id', userId);

    if (parsed.data.olderThanDays !== undefined) {
      const cutoff = new Date(
        Date.now() - parsed.data.olderThanDays * 24 * 60 * 60 * 1000
      ).toISOString();
      query = query.lt('updated_at', cutoff);
    }

    const { data, error } = await query.select('id');
    if (error) {
      request.log.error({ err: error }, 'Failed to delete conversations');
      return reply.code(500).send({ error: 'Failed to delete conversations' });
    }

    return { deletedCount: data?.length ?? 0 };
  });
}
