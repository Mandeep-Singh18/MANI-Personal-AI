import type { FastifyReply, FastifyRequest } from 'fastify';

const DAILY_LIMIT = Number(process.env.DAILY_QUOTA_LIMIT) || 500;
const MINUTE_LIMIT = Number(process.env.MINUTE_QUOTA_LIMIT) || 15;

interface QuotaBucket {
  dayKey: string;
  dayCount: number;
  minuteKey: number;
  minuteCount: number;
}

const buckets = new Map<string, QuotaBucket>();

function getUtcDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getMinuteKey(): number {
  return Math.floor(Date.now() / 60000);
}

/**
 * Checks and increments per-user daily and per-minute quota.
 * Returns { allowed: true } or { allowed: false, reason: string }.
 */
export function consumeUserQuota(userId: string): { allowed: boolean; reason?: string } {
  const dayKey = getUtcDayKey();
  const minuteKey = getMinuteKey();

  let bucket = buckets.get(userId);
  if (!bucket) {
    bucket = { dayKey, dayCount: 0, minuteKey, minuteCount: 0 };
    buckets.set(userId, bucket);
  }

  if (bucket.dayKey !== dayKey) {
    bucket.dayKey = dayKey;
    bucket.dayCount = 0;
  }

  if (bucket.minuteKey !== minuteKey) {
    bucket.minuteKey = minuteKey;
    bucket.minuteCount = 0;
  }

  if (bucket.minuteCount >= MINUTE_LIMIT) {
    return {
      allowed: false,
      reason: `Burst limit reached (${MINUTE_LIMIT} AI requests/min). Please wait a moment.`,
    };
  }

  if (bucket.dayCount >= DAILY_LIMIT) {
    return {
      allowed: false,
      reason: `Daily quota reached (${DAILY_LIMIT} AI requests/day) to protect free-tier limits.`,
    };
  }

  bucket.minuteCount += 1;
  bucket.dayCount += 1;
  return { allowed: true };
}

/**
 * Fastify preHandler enforcing per-user daily and burst quota.
 */
export async function enforceQuota(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const userId = request.user?.id;
  if (!userId) return;

  const check = consumeUserQuota(userId);
  if (!check.allowed) {
    return reply.code(429).send({
      error: 'Too Many Requests',
      message: check.reason,
    });
  }
}
