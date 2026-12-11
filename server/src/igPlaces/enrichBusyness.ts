import { inChildSpan } from '../tracing';
import type { BusynessFetcher } from './fetchBusyness';
import type { SupabaseClient } from './supabase';

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 60_000;

type ClaimedPlace = Parameters<BusynessFetcher>[0] & {
  id: number;
  busyness_due_at: string;
  busyness_attempts: number;
};

export function createBusynessEnrichment(sb: Pick<SupabaseClient, 'rpc' | 'update'>, fetchBusyness: BusynessFetcher) {
  return {
    async claim() {
      try {
        const rows = await sb.rpc<ClaimedPlace[]>('ig_claim_busyness');
        return rows?.[0] ?? null;
      } catch (error) {
        console.warn('[ig:busyness] claim failed:', error);
        return null;
      }
    },
    async process(place: ClaimedPlace, signal: AbortSignal) {
      const lease = { id: place.id, busyness_due_at: place.busyness_due_at };
      // The last worker may have expired during its final attempt.
      if (place.busyness_attempts > MAX_ATTEMPTS) {
        await sb.update('instagram_places', { busyness_due_at: null }, lease, { select: 'id' });
        return;
      }
      let result;
      try {
        result = await inChildSpan('instagram busyness', {}, () => fetchBusyness(place, signal));
      } catch (err) {
        signal.throwIfAborted();
        const retryAt = place.busyness_attempts < MAX_ATTEMPTS
          ? new Date(Date.now() + RETRY_DELAY_MS).toISOString() : null;
        await sb.update('instagram_places', { busyness_due_at: retryAt }, lease, { select: 'id' });
        throw err;
      }
      signal.throwIfAborted();
      if (result.retryAfterMs !== undefined && place.busyness_attempts < MAX_ATTEMPTS) {
        const retryAt = new Date(Date.now() + result.retryAfterMs).toISOString();
        await sb.update('instagram_places', { busyness_due_at: retryAt }, lease, { select: 'id' });
        return;
      }
      await sb.update('instagram_places', {
        busyness: result.busyness,
        busyness_source: result.source,
        busyness_confidence: result.confidence,
        busyness_due_at: null,
      }, lease, { select: 'id' });
    },
  };
}
