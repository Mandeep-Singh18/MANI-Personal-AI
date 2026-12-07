import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../config/supabase.js';
import { requireAuth } from '../../middleware/auth.js';

const MAX_TOP_THREE = 3;

const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(300),
  is_top_three: z.boolean().default(false),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});

const updateTaskSchema = z.object({
  status: z.enum(['pending', 'done']).optional(),
  is_top_three: z.boolean().optional(),
  title: z.string().trim().min(1).max(300).optional(),
});

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

async function countActiveTopThree(userId: string, excludeTaskId?: string): Promise<number> {
  const supabase = getSupabaseAdmin();
  let query = supabase
    .from('tasks')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('is_top_three', true)
    .eq('status', 'pending');

  if (excludeTaskId) {
    query = query.neq('id', excludeTaskId);
  }

  const { count, error } = await query;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/**
 * Registers Attention Manager (Top 3 Daily Priorities) routes.
 */
export async function tasksRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/tasks', { preHandler: requireAuth }, async (request, reply) => {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('tasks')
      .select('id, title, is_top_three, status, due_date, created_at, updated_at')
      .eq('user_id', request.user!.id)
      .order('is_top_three', { ascending: false })
      .order('status', { ascending: true })
      .order('created_at', { ascending: false });

    if (error) {
      request.log.error({ err: error }, 'Failed to fetch tasks');
      return reply.code(500).send({ error: 'Failed to load tasks' });
    }

    return { tasks: data ?? [] };
  });

  app.post('/api/tasks', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = createTaskSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid request body', details: parsed.error.flatten() });
    }

    const userId = request.user!.id;
    try {
      if (parsed.data.is_top_three) {
        const activeCount = await countActiveTopThree(userId);
        if (activeCount >= MAX_TOP_THREE) {
          return reply.code(400).send({
            error: 'Top 3 limit reached',
            message: 'You already have 3 active Top 3 priorities. Complete or remove one first.',
          });
        }
      }

      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('tasks')
        .insert({
          user_id: userId,
          title: parsed.data.title,
          is_top_three: parsed.data.is_top_three,
          due_date: parsed.data.due_date ?? null,
        })
        .select('id, title, is_top_three, status, due_date, created_at, updated_at')
        .single();

      if (error) throw new Error(error.message);
      return reply.code(201).send({ task: data });
    } catch (err) {
      request.log.error({ err }, 'Failed to create task');
      return reply.code(500).send({ error: 'Failed to create task' });
    }
  });

  app.patch('/api/tasks/:id', { preHandler: requireAuth }, async (request, reply) => {
    const paramsParsed = idParamsSchema.safeParse(request.params);
    if (!paramsParsed.success) {
      return reply.code(400).send({ error: 'Invalid task ID' });
    }

    const bodyParsed = updateTaskSchema.safeParse(request.body);
    if (!bodyParsed.success) {
      return reply.code(400).send({ error: 'Invalid request body', details: bodyParsed.error.flatten() });
    }

    const userId = request.user!.id;
    const taskId = paramsParsed.data.id;
    const supabase = getSupabaseAdmin();

    try {
      const { data: existing, error: fetchErr } = await supabase
        .from('tasks')
        .select('id, is_top_three, status')
        .eq('id', taskId)
        .eq('user_id', userId)
        .maybeSingle();

      if (fetchErr) throw new Error(fetchErr.message);
      if (!existing) {
        return reply.code(404).send({ error: 'Task not found' });
      }

      const nextTopThree = bodyParsed.data.is_top_three ?? existing.is_top_three;
      const nextStatus = bodyParsed.data.status ?? existing.status;

      if (nextTopThree && nextStatus === 'pending') {
        const activeCount = await countActiveTopThree(userId, taskId);
        if (activeCount >= MAX_TOP_THREE) {
          return reply.code(400).send({
            error: 'Top 3 limit reached',
            message: 'You already have 3 active Top 3 priorities. Complete or remove one first.',
          });
        }
      }

      const patch: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      if (bodyParsed.data.status !== undefined) patch.status = bodyParsed.data.status;
      if (bodyParsed.data.is_top_three !== undefined) patch.is_top_three = bodyParsed.data.is_top_three;
      if (bodyParsed.data.title !== undefined) patch.title = bodyParsed.data.title;

      const { data, error } = await supabase
        .from('tasks')
        .update(patch)
        .eq('id', taskId)
        .eq('user_id', userId)
        .select('id, title, is_top_three, status, due_date, created_at, updated_at')
        .single();

      if (error) throw new Error(error.message);
      return { task: data };
    } catch (err) {
      request.log.error({ err }, 'Failed to update task');
      return reply.code(500).send({ error: 'Failed to update task' });
    }
  });

  app.delete('/api/tasks/:id', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = idParamsSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid task ID' });
    }

    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from('tasks')
      .delete()
      .eq('id', parsed.data.id)
      .eq('user_id', request.user!.id);

    if (error) {
      request.log.error({ err: error }, 'Failed to delete task');
      return reply.code(500).send({ error: 'Failed to delete task' });
    }

    return { deleted: true, id: parsed.data.id };
  });
}
