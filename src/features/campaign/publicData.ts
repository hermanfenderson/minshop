import type { D1Database } from '@cloudflare/workers-types';
import { getConfig } from '../../config.ts';
import { campaignVoucherFacts, getCampaignLevels, levelNameMaps, levelOffers, type CampaignRow } from './db.ts';
import { campaignJson, type CampaignJson } from './public.ts';
import { mediaUrl } from '../media/url.ts';

/** A campaign's public JSON from the database (null while it has not opened). */
export async function loadCampaignJson(
  db: D1Database,
  campaign: CampaignRow,
  opts: { sourceLocale: string; now?: Date },
): Promise<CampaignJson | null> {
  const levels = await getCampaignLevels(db, campaign);
  const ids = levels.map((l) => l.productId);
  const [facts, levelNames, offers] = await Promise.all([
    campaignVoucherFacts(db, campaign.id),
    levelNameMaps(db, ids),
    levelOffers(db, ids),
  ]);
  return campaignJson({
    campaign,
    currency: getConfig().currency,
    levels,
    levelNames,
    offers,
    facts,
    photoUrl: (key) => mediaUrl(key, getConfig().images.baseUrl),
    sourceLocale: opts.sourceLocale,
    now: opts.now ?? new Date(),
  });
}
