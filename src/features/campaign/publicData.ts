import type { D1Database } from '@cloudflare/workers-types';
import { getConfig } from '../../config.ts';
import { campaignVoucherFacts, getCampaignLevels, levelNameMaps, type CampaignRow } from './db.ts';
import { campaignJson, type CampaignJson } from './public.ts';

/** A campaign's public JSON from the database (null while it has not opened). */
export async function loadCampaignJson(
  db: D1Database,
  campaign: CampaignRow,
  opts: { sourceLocale: string; pageUrl: string | null; now?: Date },
): Promise<CampaignJson | null> {
  const levels = await getCampaignLevels(db, campaign);
  const [facts, levelNames] = await Promise.all([
    campaignVoucherFacts(db, campaign.id),
    levelNameMaps(db, levels.map((l) => l.productId)),
  ]);
  return campaignJson({
    campaign,
    currency: getConfig().currency,
    levels,
    levelNames,
    facts,
    sourceLocale: opts.sourceLocale,
    pageUrl: opts.pageUrl,
    now: opts.now ?? new Date(),
  });
}
