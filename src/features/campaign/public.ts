/**
 * Crowdfunding (R13): the public description of a campaign, as JSON. One shape
 * for three readers: the website's home block (current campaign), the
 * campaign page, and the archive, which keeps a frozen copy of a CLOSED
 * campaign's JSON and renders the edition's static campaign page from it (so
 * the snapshot carries everything that page needs: texts in every language,
 * dates, final numbers, milestones, level names, the wall). Pure.
 *
 * Never in it: the internal funding need, a goal the admin keeps private,
 * amounts per donor, anything about a donor but the name they chose to show.
 */
import type { Audience, CampaignLevel } from './levels.ts';
import { campaignTotals, donorWall, supporterMap, type CampaignVoucherFact, type MapPoint } from './stats.ts';
import { campaignPhase, daysLeft, goalPercent, milestonesWithStatus, type Milestone } from './window.ts';

export const CAMPAIGN_JSON_SCHEMA = 'minshop.campaign/1';

/** Text maps keyed by locale code. */
export type Texts = Record<string, string>;

export interface CampaignJson {
  schema: typeof CAMPAIGN_JSON_SCHEMA;
  slug: string;
  status: 'open' | 'closed';
  startsAt: string;
  endsAt: string;
  daysLeft: number;
  currency: string;
  name: Texts;
  intro: Texts;
  funds: Texts;
  videoUrl: string | null;
  /** The campaign's page on the website, per language (set in the admin). */
  pageUrl: Texts;
  raisedCents: number;
  donors: number;
  /** Only when the admin made the goal public. */
  goal: { cents: number; percent: number } | null;
  milestones: Array<{ amountCents: number; text: Texts; reached: boolean }>;
  /** Lowest first, persons before companies. `productId` is the shop's public
   *  product id (what the cart takes), `slug` its product page; `gives` is the
   *  voucher's list per locale. */
  levels: Array<{
    audience: Audience;
    thresholdCents: number;
    name: Texts;
    productId: string | null;
    slug: string | null;
    available: boolean;
    gives: Record<string, string[]>;
  }>;
  wall: {
    individuals: Array<{ thresholdCents: number; level: Texts; names: string[] }>;
    companies: Array<{ thresholdCents: number; level: Texts; names: string[] }>;
  };
  /** Companies on the supporters' map (confirmed by the admin); no amounts, the
   *  donation's level by name, the photo as a public URL. */
  map: Array<Omit<MapPoint, 'levelProductId' | 'photoKey'> & { level: Texts; photo: string | null }>;
  generatedAt: string;
}

export interface CampaignJsonInput {
  campaign: {
    slug: string;
    starts_at: string;
    ends_at: string;
    goal_cents: number | null;
    goal_public: number;
    video_url: string | null;
    texts: string;
    milestones: string;
  };
  currency: string;
  levels: readonly CampaignLevel[];
  /** Level product → its name per locale ("*" = the source-language name). */
  levelNames: ReadonlyMap<number, Record<string, string>>;
  /** Level product → how the site offers it (from the shop's catalog). */
  offers?: ReadonlyMap<number, { publicId: string | null; slug: string; available: boolean; gives: Record<string, string[]> }>;
  facts: readonly CampaignVoucherFact[];
  /** Media key → public URL, for the photos of the map (none: no photos). */
  photoUrl?: (imageKey: string) => string;
  /** The language product names are written in (the store's default). */
  sourceLocale: string;
  now: Date;
}

const PUBLIC_TEXTS = ['name', 'intro', 'funds', 'pageUrl'] as const;

/** {locale: {name, intro, ...}} → {name: {locale: text}, ...}, empty texts left out. */
function textsByKey(json: string): Record<(typeof PUBLIC_TEXTS)[number], Texts> {
  const out = { name: {}, intro: {}, funds: {}, pageUrl: {} } as Record<(typeof PUBLIC_TEXTS)[number], Texts>;
  let parsed: Record<string, Record<string, unknown>> = {};
  try {
    parsed = JSON.parse(json || '{}') ?? {};
  } catch {
    /* keep empty */
  }
  for (const [code, fields] of Object.entries(parsed)) {
    for (const key of PUBLIC_TEXTS) {
      const value = fields?.[key];
      if (typeof value === 'string' && value.trim()) out[key][code] = value.trim();
    }
  }
  return out;
}

function parseMilestones(json: string): Milestone<Texts>[] {
  try {
    const list = JSON.parse(json || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** A level name map with the source name ("*") filed under the store's own language. */
function levelTexts(map: Record<string, string> | undefined, sourceLocale: string): Texts {
  if (!map) return {};
  const { '*': source, ...byLocale } = map;
  return source && !byLocale[sourceLocale] ? { [sourceLocale]: source, ...byLocale } : byLocale;
}

/**
 * The JSON of a campaign that has opened; null for one that has not (its
 * texts and goal may still be drafts).
 */
export function campaignJson(input: CampaignJsonInput): CampaignJson | null {
  const { campaign, now } = input;
  const phase = campaignPhase(campaign.starts_at, campaign.ends_at, now);
  if (phase === 'upcoming') return null;
  const texts = textsByKey(campaign.texts);
  const totals = campaignTotals(input.facts);
  const thresholds = new Map(input.levels.map((l) => [l.productId, l.thresholdCents]));
  const wall = donorWall(input.facts, thresholds);
  const tier = (w: { levelProductId: number; thresholdCents: number; names: string[] }) => ({
    thresholdCents: w.thresholdCents,
    level: levelTexts(input.levelNames.get(w.levelProductId), input.sourceLocale),
    names: w.names,
  });
  const percent = campaign.goal_public === 1 ? goalPercent(totals.raisedCents, campaign.goal_cents) : null;
  return {
    schema: CAMPAIGN_JSON_SCHEMA,
    slug: campaign.slug,
    status: phase,
    startsAt: campaign.starts_at,
    endsAt: campaign.ends_at,
    daysLeft: phase === 'open' ? daysLeft(campaign.ends_at, now) : 0,
    currency: input.currency,
    name: texts.name,
    intro: texts.intro,
    funds: texts.funds,
    videoUrl: campaign.video_url,
    pageUrl: texts.pageUrl,
    raisedCents: totals.raisedCents,
    donors: totals.donors,
    goal: percent !== null && campaign.goal_cents ? { cents: campaign.goal_cents, percent } : null,
    milestones: milestonesWithStatus(parseMilestones(campaign.milestones), totals.raisedCents).map((m) => ({
      amountCents: m.amountCents,
      text: (m.text ?? {}) as Texts,
      reached: m.reached,
    })),
    levels: [...input.levels]
      .sort((a, b) => (a.audience === b.audience ? a.thresholdCents - b.thresholdCents : a.audience === 'individual' ? -1 : 1))
      .map((l) => {
        const offer = input.offers?.get(l.productId);
        return {
          audience: l.audience,
          thresholdCents: l.thresholdCents,
          name: levelTexts(input.levelNames.get(l.productId), input.sourceLocale),
          productId: offer?.publicId ?? null,
          slug: offer?.slug ?? null,
          // Once closed nothing is for sale: the archive's copy offers nothing.
          available: phase === 'open' && Boolean(offer?.available && offer.publicId),
          gives: offer?.gives ?? {},
        };
      }),
    wall: { individuals: wall.individuals.map(tier), companies: wall.companies.map(tier) },
    map: supporterMap(input.facts).map(({ levelProductId, photoKey, ...point }) => ({
      ...point,
      level: levelProductId === null ? {} : levelTexts(input.levelNames.get(levelProductId), input.sourceLocale),
      photo: photoKey && input.photoUrl ? input.photoUrl(photoKey) : null,
    })),
    generatedAt: now.toISOString(),
  };
}
