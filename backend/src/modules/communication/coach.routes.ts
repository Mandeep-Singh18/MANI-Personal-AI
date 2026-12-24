import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { enforceQuota } from '../../middleware/quota.js';
import {
  finishCoachSession,
  listCoachSessions,
  respondCoachSession,
  startCoachSession,
} from './coach.service.js';

const startSchema = z.object({
  mode: z.enum(['interview', 'tech_explain', 'fluency', 'public_speaking']),
  language: z.enum(['english', 'hindi', 'hinglish']).default('english'),
  topic: z.string().trim().min(2).max(200),
});

const respondSchema = z.object({
  message: z.string().trim().min(1).max(6000),
  durationMs: z.number().int().positive().optional(),
});

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

/**
 * Registers Communication & Interview Coach routes under /api/coach.
 */
export async function coachRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/coach/sessions', { preHandler: requireAuth }, async (request, reply) => {
    try {
      return await listCoachSessions(request.user!.id);
    } catch (err) {
      request.log.error({ err }, 'Failed to list coach sessions');
      return reply.code(500).send({ error: 'Failed to load coach sessions' });
    }
  });

  app.post('/api/coach/sessions/start', { preHandler: [requireAuth, enforceQuota] }, async (request, reply) => {
    const parsed = startSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid request body', details: parsed.error.flatten() });
    }

    try {
      const result = await startCoachSession(
        request.user!.id,
        parsed.data.mode,
        parsed.data.language,
        parsed.data.topic
      );
      return reply.code(201).send(result);
    } catch (err) {
      request.log.error({ err }, 'Failed to start coach session');
      return reply.code(500).send({
        error: 'Failed to start coach session',
        message: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.post('/api/coach/sessions/:id/respond', { preHandler: [requireAuth, enforceQuota] }, async (request, reply) => {
    const paramsParsed = idParamsSchema.safeParse(request.params);
    if (!paramsParsed.success) {
      return reply.code(400).send({ error: 'Invalid session ID' });
    }

    const bodyParsed = respondSchema.safeParse(request.body);
    if (!bodyParsed.success) {
      return reply.code(400).send({ error: 'Invalid response', details: bodyParsed.error.flatten() });
    }

    try {
      return await respondCoachSession(
        request.user!.id,
        paramsParsed.data.id,
        bodyParsed.data.message,
        bodyParsed.data.durationMs
      );
    } catch (err) {
      request.log.error({ err }, 'Failed to respond in coach session');
      return reply.code(500).send({
        error: 'Failed to process turn',
        message: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.post('/api/coach/sessions/:id/finish', { preHandler: [requireAuth, enforceQuota] }, async (request, reply) => {
    const paramsParsed = idParamsSchema.safeParse(request.params);
    if (!paramsParsed.success) {
      return reply.code(400).send({ error: 'Invalid session ID' });
    }

    try {
      return await finishCoachSession(request.user!.id, paramsParsed.data.id);
    } catch (err) {
      request.log.error({ err }, 'Failed to finish coach session');
      return reply.code(500).send({
        error: 'Failed to evaluate session',
        message: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });
}
