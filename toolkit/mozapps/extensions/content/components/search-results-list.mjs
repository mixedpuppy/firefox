/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AddonManagerListenerHandler } from "../aboutaddons-utils.mjs";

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
