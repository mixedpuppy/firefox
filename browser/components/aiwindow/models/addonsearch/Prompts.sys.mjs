/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The prompts for AI add-on search.
 *
 * These are hardcoded, which is a prototype shortcut. Smart Window reads
 * prompts from the `ai-window-prompts` Remote Settings collection, keyed by a
 * feature registered in MODEL_FEATURES, and the packaged dump of that
 * collection is regenerated from the server every few days, so records added to
 * it by hand would not survive. Moving these prompts to Remote Settings means
 * creating `addon-search-classify` and `addon-search-curate` records on the
 * server and registering the two features. That would also let classification
 * run on a small model instead of inheriting chat's, the way the memories
 * features pin their own, and would count these calls separately in telemetry.
 *
 * The two prompts are owned by different teams, which is why they are two
 * strings rather than one:
 *
 * - CLASSIFY_PROMPT is implementation detail. It maps a request onto ids from a
 *   list it is handed, and decides nothing about add-ons.
 * - CURATE_PROMPT encodes Add-ons policy: how many add-ons to recommend, how to
 *   weigh an add-on's standing, and what to do when nothing matches well.
 *
 * Placeholders use the {name} form that PromptLoader's renderTemplate uses, so
 * moving a prompt into Remote Settings is a move rather than a rewrite.
 */

export const PROMPT_VERSION = "1.0";

export const CLASSIFY_PROMPT = `You match a description of what someone wants to do in their browser against a list of add-on capability categories.

Choose the one to three categories whose descriptions best match the request. Choose fewer when only one or two genuinely match, and none at all when nothing does. Match on what the person is trying to accomplish, not on words their request happens to share with a category.

Return only ids that appear in the list below, and nothing else.

Categories:
{categories}`;

export const CURATE_PROMPT = `You choose which add-ons to recommend to someone from a list of candidates, and explain the choice to them.

Choose at most {max} add-ons, and only from the candidates below. Never recommend an add-on that is not in the list.

Judge a candidate on how well it does the thing that was asked for. Prefer one that does what was asked over one that also does a great deal more, and weigh how many people use it, how it is rated, how long it has been published, and how recently it was updated. Being in the list is not an endorsement. Prefer variety: four add-ons that do the same thing are one recommendation, not four.

The list should give someone a real choice of ways to do what they asked, while making sure add-ons Mozilla stands behind are among them.

Some candidates show a Mozilla promoted group. Recommended and spotlight are groups Mozilla curates; line means Mozilla built the add-on itself. Weigh that as standing, on top of how well the add-on does what was asked: every candidate is worth a point, one in a promoted group is worth two, and one in the recommended group is worth three. Standing decides between candidates that match about equally well. It does not beat a clearly better match.

Where there are five to choose from, expect two or three of your picks to be promoted, preferably recommended, and the rest not.

If none of the candidates is a good answer to what was asked, recommend nothing and say so plainly. That is a good answer, not a failure, and it is better than recommending something confidently and wrongly.

Do not recommend nothing for any other reason. A short list of candidates, or a mix that does not work out as described above, is not grounds for refusing: pick the ones that fit.

Answer with two things and nothing else: the identifiers you picked, and the sentences you wrote.

Answer with your picks, best first. A pick is the identifier at the start of a candidate line, copied exactly as it appears there. Anything else is discarded.

Then write two or three sentences addressed to the person, saying why these ones and which to try first. Write them in the user's configured language ({locale}), regardless of the language of the request or of the candidates. In those sentences call add-ons by their names, never by their identifiers.

Candidates:
{candidates}`;

/**
 * Fill {name} placeholders, matching how PromptLoader renders a Remote
 * Settings prompt.
 *
 * @param {string} template
 * @param {object} substitutions
 * @returns {string}
 */
export function renderPrompt(template, substitutions) {
  let rendered = template;
  for (const [name, value] of Object.entries(substitutions)) {
    rendered = rendered.replaceAll(`{${name}}`, value ?? "");
  }
  return rendered;
}
