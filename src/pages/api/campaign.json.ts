import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { campaignOpenAt, listCampaigns } from '../../features/campaign/db';
import { campaignPhase } from '../../features/campaign/window';
import { loadCampaignJson } from '../../features/campaign/publicData';
import { catalogJson, catalogPreflight } from '../../features/catalog/http';
import { languageSettings } from '../../features/i18n/settings';

export const prerender = false;

export const OPTIONS: APIRoute = () => catalogPreflight();

/**
 * GET /api/campaign.json — for the website (R13): the campaign open right now
 * (`open: true`; the home block shows only then), otherwise the last one that
 * closed (`open: false`), so the campaign page keeps its final numbers and wall
 * until the edition is archived. `{ "open": false }` alone when there is none.
 * Cached briefly: the counter does not need to be live to the second.
 */
export const GET: APIRoute = async ({ locals }) => {
  const now = new Date();
  const all = await listCampaigns(env.DB);
  const open = campaignOpenAt(all, now);
  const campaign =
    open ??
    all
      .filter((c) => campaignPhase(c.starts_at, c.ends_at, now) === 'closed')
      .sort((a, b) => Date.parse(b.ends_at) - Date.parse(a.ends_at))[0] ??
    null;
  const json = campaign
    ? await loadCampaignJson(env.DB, campaign, {
        sourceLocale: languageSettings(locals.settings).contentSourceLocale,
      })
    : null;
  const res = catalogJson(json ? { open: json.status === 'open', campaign: json } : { open: false });
  res.headers.set('cache-control', 'public, max-age=60');
  return res;
};
