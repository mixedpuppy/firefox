/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  AddonManagerListenerHandler,
  formatUTMParams,
} from "../aboutaddons-utils.mjs";

const { AddonManager } = ChromeUtils.importESModule(
  "resource://gre/modules/AddonManager.sys.mjs"
);

// A search action answers with add-ons and then asks for the results view. The
// view is reached by a URL, so the add-ons are left here for it to pick up
// rather than threaded through the view id, which only carries the query.
let pendingResults = null;

/**
 * Hand the results of a search to the view that is about to be shown.
 *
 * @param {object[]} addons
 *   AddonSearchResult objects, in the order they should appear.
 */
export function setSearchResults(addons) {
  pendingResults = addons;
}

/**
 * Take the results handed over for the view being shown.
 *
 * @returns {object[]|null} Null when the view was reached some other way, such
 *   as going back to it, in which case there is nothing to show.
 */
export function takeSearchResults() {
  const results = pendingResults;
  pendingResults = null;
  return results;
}

/**
 * recommended-addon-card was written for AMO's discovery API and reads a
 * DiscoAddonWrapper. An AddonSearchResult carries the same information under
 * two different names, and has no editorial description, so its summary stands
 * in for one.
 *
 * @param {object} result An AddonSearchResult.
 * @returns {object} Something the card can read.
 */
function toCardAddon(result) {
  return {
    id: result.id,
    type: result.type,
    name: result.name,
    screenshots: result.screenshots,
    sourceURI: result.sourceURI,
    creator: result.creator,
    averageRating: result.averageRating,
    dailyUsers: result.dailyUsers,
    icons: result.icons,
    editorialDescription: result.description,
    amoListingUrl: result.amoListingURL,
    taarRecommended: false,
  };
}

// The promoted groups about:addons has a badge for. There is no badge for
// spotlight anywhere in the tree, so a spotlight add-on shows unbadged.
const PROMOTED_BADGES = new Map([
  [
    "recommended",
    {
      className: "addon-badge-recommended",
      l10nId: "addon-badge-recommended4",
    },
  ],
  ["line", { className: "addon-badge-line", l10nId: "addon-badge-line4" }],
]);

/**
 * Add what Mozilla says about an add-on, and a way to go and read about it.
 *
 * recommended-addon-card replaces the name container that carries badges, so
 * neither it nor the discovery pane has ever shown them, and the only link to
 * AMO it offers is hidden on the author's name. Done here rather than in the
 * card so that the discovery pane is left exactly as it is.
 *
 * @param {Element} card
 * @param {object} result An AddonSearchResult.
 */
function decorateName(card, result) {
  // The card puts the name above the author, with the install buttons as
  // siblings of both, so anything appended to the container lands past the
  // buttons. Badges belong beside the name, as they are on AMO and on an
  // installed add-on, so the name moves into a row of its own.
  const name = card.querySelector(".disco-addon-name");
  if (!name) {
    return;
  }
  const nameContainer = document.createElement("div");
  nameContainer.className = "disco-addon-name-row";
  name.replaceWith(nameContainer);
  nameContainer.append(name);

  // Not filtered by application: which promotions apply where is a judgement
  // the caller makes, and naming an application here would put a browser
  // assumption in the Add-ons Manager.
  for (const promotion of result.promoted ?? []) {
    const badge = PROMOTED_BADGES.get(promotion.category);
    if (!badge) {
      continue;
    }
    const el = document.createElement("a", { is: "moz-support-link" });
    el.className = `addon-badge ${badge.className}`;
    el.setAttribute("support-page", "add-on-badges");
    el.setAttribute("utm-content", "promoted-addon-badge");
    document.l10n.setAttributes(el, badge.l10nId);
    nameContainer.append(el);
  }

  // The card points the author's name at the add-on's listing, deliberately,
  // because that was the only link it had. Now that the icon above goes there,
  // two links to one place is worse than one link each to two: point the
  // author at the author.
  const author = card.querySelector(".disco-addon-author a");
  if (author && result.creator?.url) {
    author.href = formatUTMParams(
      "addons-manager-search-result",
      result.creator.url
    );
  }

  if (!result.amoListingURL) {
    return;
  }
  const link = document.createElement("a");
  link.className = "addon-listing-link";
  link.href = formatUTMParams(
    "addons-manager-search-result",
    result.amoListingURL
  );
  link.target = "_blank";
  document.l10n.setAttributes(link, "addon-search-result-listing-link");
  const icon = document.createElement("img");
  icon.src = "chrome://global/skin/icons/open-in-new.svg";
  icon.alt = "";
  link.append(icon);
  nameContainer.append(link);
}

class SearchResultsList extends HTMLElement {
  connectedCallback() {
    AddonManagerListenerHandler.addListener(this);
  }

  disconnectedCallback() {
    AddonManagerListenerHandler.removeListener(this);
  }

  /**
   * @param {object[]} results AddonSearchResult objects.
   */
  async setResults(results) {
    this.textContent = "";

    const frag = document.createDocumentFragment();
    for (const result of results) {
      const card = document.createElement("recommended-addon-card");
      card.setDiscoAddon(toCardAddon(result));
      decorateName(card, result);
      frag.append(card);
    }
    this.append(frag);

    await this.#updateInstalledState();
  }

  #cardFor(addonId) {
    return Array.from(this.children).find(card => card.addonId === addonId);
  }

  async #updateInstalledState() {
    const cards = Array.from(this.children);
    const addons = await AddonManager.getAddonsByIDs(
      cards.map(card => card.addonId)
    );
    cards.forEach((card, i) => card.setAddon(addons[i]));
  }

  // AddonManagerListenerHandler methods, so a card shows the right button
  // while someone installs from these results.

  onInstalled(addon) {
    this.#cardFor(addon.id)?.setAddon(addon);
  }

  onUninstalled(addon) {
    this.#cardFor(addon.id)?.setAddon(null);
  }
}
customElements.define("search-results-list", SearchResultsList);
