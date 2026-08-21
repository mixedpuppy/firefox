/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  makeJSONSchemaBlob,
  MODEL_FEATURES,
  parseAndExtractJSON,
} from "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs";
import { openAIEngine } from "moz-src:///browser/components/aiwindow/models/openAIEngine.sys.mjs";
import { buildConversation } from "moz-src:///browser/components/aiwindow/models/PromptLoader.sys.mjs";
import {
  CLASSIFY_PROMPT,
  CURATE_PROMPT,
  PROMPT_VERSION,
  renderPrompt,
} from "moz-src:///browser/components/aiwindow/models/addonsearch/Prompts.sys.mjs";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  AddonTaxonomy: "resource://gre/modules/addons/AddonTaxonomy.sys.mjs",
});

ChromeUtils.defineLazyGetter(lazy, "console", () =>
  console.createInstance({
    prefix: "AddonSearch",
    maxLogLevelPref: "browser.smartwindow.addonSearch.logLevel",
  })
);

// How many of the most used add-ons in the matched categories are offered to
// the curation call, and how many it may recommend.
const MAX_CANDIDATES = 25;
const MAX_RESULTS = 5;

// This module only runs on desktop Firefox, so promotions for other
// applications are not relevant to what we recommend.
const AMO_APPLICATION = "firefox";

// The promoted groups worth weighing when recommending. Deliberately wider
// than AMO's own `badged` value, which covers line and recommended only.
// notable and strategic are left out. Being promoted does not mean every
// version was reviewed, so this says an add-on is long-standing and curated
// rather than anything about a particular version.
//
// The group is passed to the model as AMO's category id rather than as a
// display name. What the group means is explained once in the curation prompt,
// so there is no table of English names here to be mistaken for strings a
// person sees. Those live in aboutAddons.ftl.
const PROMOTED_GROUPS = new Set(["line", "recommended", "spotlight"]);

const CLASSIFICATION_SCHEMA = {
  type: "object",
  properties: {
    category_ids: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: ["category_ids"],
  additionalProperties: false,
};

const CURATION_SCHEMA = {
  type: "object",
  properties: {
    addon_ids: {
      type: "array",
      items: { type: "string" },
    },
    commentary: { type: "string" },
  },
  required: ["addon_ids", "commentary"],
  additionalProperties: false,
};

/**
 * Run one inference call with a structured response.
 *
 * The feature is chat because a feature has to be registered in Remote Settings
 * before it can be named here, and add-on search has none of its own. See
 * Prompts.sys.mjs. The prompt is ours; the model and its parameters are chat's.
 *
 * @param {object} options
 * @param {string} options.schemaName
 * @param {object} options.schema
 * @param {string} options.systemPrompt
 * @param {string} options.query
 * @param {object} options.fallback - Returned when the model's reply will not parse.
 * @returns {Promise<object>}
 */
async function runInference({
  schemaName,
  schema,
  systemPrompt,
  query,
  fallback,
}) {
  const conversation = await buildConversation(MODEL_FEATURES.CHAT);
  conversation.setSystemMessage({
    body: systemPrompt,
    version: PROMPT_VERSION,
  });
  conversation.addUserMessage(query);

  const response = await conversation.run({
    fxAccountToken: await openAIEngine.getFxAccountToken(),
    tools: [],
    inferenceParams: {
      // Strict, so the shape is enforced rather than suggested. Without it a
      // model can wander: one reply ran to thousands of lines of unterminated
      // JSON for a request whose answer is a few ids and three sentences.
      response_format: makeJSONSchemaBlob(schemaName, schema, true),
    },
  });

  const parsed = parseAndExtractJSON(response, fallback);
  if (parsed === fallback) {
    const raw = response?.finalOutput ?? "";
    lazy.console.warn(
      `${schemaName} reply did not parse, ${raw.length} chars: ${raw.slice(0, 200)}`
    );
  }
  return parsed;
}

function describeCategory(category) {
  return `- ${category.id}: ${category.description} (${category.area})`;
}

/**
 * The AMO promoted groups this add-on is in for this application, as AMO's own
 * category ids. Exported so the chat tool reports what curation was given
 * rather than deciding it a second time.
 *
 * @param {object} addon
 * @returns {string[]}
 */
export function promotedGroups(addon) {
  return (addon.promoted ?? [])
    .filter(
      promotion =>
        PROMOTED_GROUPS.has(promotion.category) &&
        promotion.apps?.includes(AMO_APPLICATION)
    )
    .map(promotion => promotion.category);
}

function describeCandidate(addon) {
  const standing = [];
  if (addon.dailyUsers) {
    standing.push(`${addon.dailyUsers} daily users`);
  }
  if (addon.averageRating) {
    standing.push(`rated ${addon.averageRating.toFixed(1)} out of 5`);
  }
  if (addon.updateDate) {
    standing.push(`updated ${addon.updateDate.toISOString().slice(0, 10)}`);
  }
  if (addon.creationDate) {
    standing.push(
      `first published ${addon.creationDate.toISOString().slice(0, 10)}`
    );
  }
  const promoted = promotedGroups(addon);
  if (promoted.length) {
    standing.push(`Mozilla promoted: ${promoted.join(", ")}`);
  }

  const summary = (addon.description ?? "").replace(/\s+/g, " ").trim();
  return `- ${addon.id}: ${addon.name}. ${summary} (${standing.join(", ")})`;
}

/**
 * Pick the categories that match the request. Ids the model invents are
 * dropped, so a result can only ever come from the taxonomy.
 *
 * @param {string} query
 * @param {Array<object>} categories
 * @returns {Promise<string[]>}
 */
async function classify(query, categories) {
  const { category_ids: categoryIds } = await runInference({
    schemaName: "AddonSearchClassification",
    schema: CLASSIFICATION_SCHEMA,
    systemPrompt: renderPrompt(CLASSIFY_PROMPT, {
      categories: categories.map(describeCategory).join("\n"),
    }),
    query,
    fallback: { category_ids: [] },
  });

  const known = new Set(categories.map(category => category.id));
  return categoryIds.filter(id => known.has(id));
}

/**
 * Narrow the candidates and explain the choice. Identifiers the model invents
 * are dropped here too.
 *
 * @param {string} query
 * @param {Array<object>} candidates
 * @returns {Promise<{addons: object[], commentary: string}>}
 */
async function curate(query, candidates) {
  const { addon_ids: addonIds, commentary } = await runInference({
    schemaName: "AddonSearchCuration",
    schema: CURATION_SCHEMA,
    systemPrompt: renderPrompt(CURATE_PROMPT, {
      max: MAX_RESULTS,
      locale: Services.locale.appLocaleAsBCP47,
      candidates: candidates.map(describeCandidate).join("\n"),
    }),
    query,
    fallback: { addon_ids: [], commentary: "" },
  });

  const byId = new Map(candidates.map(addon => [addon.id, addon]));
  const unknown = addonIds.filter(id => !byId.has(id));
  if (unknown.length) {
    lazy.console.warn(
      `Curation named add-ons that were not offered to it: ${unknown.join(", ")}`
    );
  }
  const addons = addonIds
    .map(id => byId.get(id))
    .filter(Boolean)
    .slice(0, MAX_RESULTS);

  return { addons, commentary };
}

/**
 * Find add-ons matching a plain-language request.
 *
 * The request is classified into taxonomy categories, the add-ons in those
 * categories are looked up on AMO, and the most used of them are narrowed to a
 * handful with an explanation. Results can only come from the taxonomy.
 *
 * This is the one implementation of the pipeline. Both the chat tool and
 * about:addons call it, so they cannot drift apart.
 *
 * `commentary` is written by the model and is empty when the search did not
 * reach the curation call. A caller that needs to tell someone nothing was
 * found should say so in its own localized string rather than relying on this.
 *
 * @param {string} query
 * @returns {Promise<{categoryIds: string[], addons: object[], commentary: string}>}
 */
export async function searchAddons(query) {
  const categories = await lazy.AddonTaxonomy.listCategories();

  const categoryIds = await classify(query, categories);
  if (!categoryIds.length) {
    lazy.console.debug("No category matched the request");
    return { categoryIds: [], addons: [], commentary: "" };
  }
  lazy.console.debug(`Matched categories: ${categoryIds.join(", ")}`);

  const candidates = await lazy.AddonTaxonomy.getAddonsForCategories(
    categoryIds,
    { limit: MAX_CANDIDATES }
  );
  lazy.console.debug(`${candidates.length} candidates offered for curation`);
  if (!candidates.length) {
    return { categoryIds, addons: [], commentary: "" };
  }

  const { addons, commentary } = await curate(query, candidates);
  lazy.console.debug(
    `Recommending ${addons.length} add-ons: ${commentary || "no commentary"}`
  );

  return { categoryIds, addons, commentary };
}
