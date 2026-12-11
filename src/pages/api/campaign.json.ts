import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getOpenCampaign } from '../../features/campaign/db';
import { loadCampaignJson } from '../../features/campaign/publicData';
import { catalogJson, catalogPreflight } from '../../features/catalog/http';
import { languageSettings } from '../../features/i18n/settings';

export const prerender = false;

export const OPTIONS: APIRoute = () => catalogPreflight();

/**
 * GET /api/campaign.json — the campaign open right now (R13), for the
 * website's home block: `{ "open": false }` when there is none. Cached
 * briefly: the counter does not need to be live to the second.
 */
export const GET: APIRoute = async ({ locals }) => {
  const campaign = await getOpenCampaign(env.DB);
  const json = campaign
    ? await loadCampaignJson(env.DB, campaign, {
        sourceLocale: languageSettings(locals.settings).contentSourceLocale,
        pageUrl: locals.urls.absolute(`/${campaign.slug}/`),
      })
    : null;
  const res = catalogJson(json ? { open: true, campaign: json } : { open: false });
  res.headers.set('cache-control', 'public, max-age=60');
  return res;
};
