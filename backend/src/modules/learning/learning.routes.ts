import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { enforceQuota } from '../../middleware/quota.js';
import { listTopics, startTopic, submitStepInteraction } from './learning.service.js';

const startSchema = z.object({
  topic: z.string().trim().min(2).max(200),
});

const respondSchema = z.object({
  message: z.string().trim().min(1).max(4000),
});

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

/**
 * Registers Structured Learning Agent routes under /api/learning.
 */
export async function learningRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/learning', { preHandler: requireAuth }, async (request, reply) => {
    try {
      const topics = await listTopics(request.user!.id);
      return { topics };
    } catch (err) {
      request.log.error({ err }, 'Failed to list learning topics');
      return reply.code(500).send({ error: 'Failed to load learning topics' });
    }
  });

  app.post('/api/learning/start', { preHandler: [requireAuth, enforceQuota] }, async (request, reply) => {
    const parsed = startSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid topic', details: parsed.error.flatten() });
    }

    try {
      const result = await startTopic(request.user!.id, parsed.data.topic);
      return reply.code(201).send(result);
    } catch (err) {
      request.log.error({ err }, 'Failed to start learning topic');
      return reply.code(500).send({
        error: 'Failed to start topic',
        message: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.post('/api/learning/:id/respond', { preHandler: [requireAuth, enforceQuota] }, async (request, reply) => {
    const paramsParsed = idParamsSchema.safeParse(request.params);
    if (!paramsParsed.success) {
      return reply.code(400).send({ error: 'Invalid topic ID' });
    }

    const bodyParsed = respondSchema.safeParse(request.body);
    if (!bodyParsed.success) {
      return reply.code(400).send({ error: 'Invalid message', details: bodyParsed.error.flatten() });
    }

    try {
      const result = await submitStepInteraction(
        request.user!.id,
        paramsParsed.data.id,
        bodyParsed.data.message
      );
      return result;
    } catch (err) {
      request.log.error({ err }, 'Failed to process learning response');
      return reply.code(500).send({
        error: 'Failed to process response',
        message: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });
}
