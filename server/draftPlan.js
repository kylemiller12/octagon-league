import { resolveDraftPlan } from "./draft.js";
import { defaultDraftAt } from "./time.js";

const OPEN_PHASE = new Set(["setup", "draft"]);

// Fills a seed, round-1 order, and draft time for an event that was inserted
// without them. Cards that already have picks, including UFC 336, are left
// alone so their order stays the one they were drafted with.
export async function ensureDraftPlans(repo) {
  const events = await repo.listEvents();
  let players = null;
  for (const event of events) {
    // UFC 336 is league number 1. It keeps the original rotation and has no draft clock.
    if (event.league_number === 1) continue;
    if (!OPEN_PHASE.has(event.phase)) continue;
    const fields = {};
    if (!event.draft_at) fields.draft_at = defaultDraftAt(event.event_date);
    if (!event.is_championship && !event.draft_order) {
      const picks = await repo.picksForEvent(event.id);
      if (!picks.length) {
        if (!players) players = await repo.getPlayers();
        const plan = resolveDraftPlan(players, { seed: event.draft_seed });
        fields.draft_seed = plan.draft_seed;
        fields.draft_order = plan.draft_order;
      }
    }
    if (fields.draft_at || fields.draft_order) await repo.fillEmptyDraft(event.id, fields);
  }
}
