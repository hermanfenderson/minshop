import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getCampaignBySlug } from '../../../features/campaign/db';
import { loadCampaignJson } from '../../../features/campaign/publicData';
import { catalogJson, catalogPreflight } from '../../../features/catalog/http';
import { languageSettings } from '../../../features/i18n/settings';

export const prerender = false;

export const OPTIONS: APIRoute = () => catalogPreflight();

/**
 * GET /api/campaigns/<slug>.json — one campaign (R13), open or closed. A
 * closed campaign's JSON is final: the edition archive keeps a frozen copy and
 * renders its static campaign page from it. 404 before it opens.
 */
export const GET: APIRoute = async ({ params, locals }) => {
  const campaign = params.slug ? await getCampaignBySlug(env.DB, params.slug) : null;
  const json = campaign
    ? await loadCampaignJson(env.DB, campaign, {
        sourceLocale: languageSettings(locals.settings).contentSourceLocale,
        pageUrl: locals.urls.absolute(`/${campaign.slug}/`),
      })
    : null;
  if (!json) return catalogJson({ error: 'Not found' }, 404);
  const res = catalogJson(json);
  res.headers.set('cache-control', json.status === 'closed' ? 'public, max-age=3600' : 'public, max-age=60');
  return res;
};
