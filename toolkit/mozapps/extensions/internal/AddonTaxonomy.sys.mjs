/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  AddonRepository: "resource://gre/modules/addons/AddonRepository.sys.mjs",
  RemoteSettings: "resource://services-settings/remote-settings.sys.mjs",
});

const RS_COLLECTION = "addons-taxonomy";

// AMO accepts a page size of at most 50, and AddonRepository follows every page
// of results, so this changes how many round trips a lookup takes rather than
// how many add-ons come back.
const AMO_PAGE_SIZE = 50;

// How many add-ons a lookup returns by default, most used first.
const DEFAULT_LIMIT = 25;

let client = null;
let taxonomyPromise = null;

function setClient(newClient) {
  client = newClient;
  taxonomyPromise = null;

  // A taxonomy change should reach a running Firefox without a restart.
  client?.on("sync", () => {
    taxonomyPromise = null;
  });
}

function getClient() {
  if (!client) {
    setClient(lazy.RemoteSettings(RS_COLLECTION, { bucketName: "main" }));
  }
  return client;
}

/**
 * The taxonomy as an array of top-level category records, each a tree whose
 * leaves carry add-on identifiers. Cached until the collection syncs.
 *
 * @returns {Promise<object[]>}
 */
function loadTaxonomy() {
  if (!taxonomyPromise) {
    taxonomyPromise = getClient()
      .get()
      .catch(error => {
        taxonomyPromise = null;
        throw error;
      });
  }
  return taxonomyPromise;
}

function visitLeaves(categories, visit, parentArea = null) {
  for (const node of categories) {
    const area = parentArea ?? node.label;
    if (node.children) {
      visitLeaves(node.children, visit, area);
    } else {
      visit(node, area);
    }
  }
}

/**
 * The curated mapping of capability categories onto add-ons.
 *
 * The taxonomy is authored by the Add-ons group and ships as a Remote Settings
 * collection, so it can change without a Firefox release. See
 * docs/addon-taxonomy.md.
 */
export const AddonTaxonomy = {
  /**
   * The categories that carry add-ons, flattened. `area` is the top-level
   * category a leaf sits under, which places it without needing the tree.
   *
   * @returns {Promise<Array<{id: string, label: string, description: string,
   *   area: string}>>}
   */
  async listCategories() {
    const taxonomy = await loadTaxonomy();
    const categories = [];
    visitLeaves(taxonomy, (node, area) =>
      categories.push({
        id: node.id,
        label: node.label,
        description: node.description,
        area,
      })
    );
    return categories;
  },

  /**
   * The add-ons in the given categories. An add-on in more than one of them is
   * returned once, which is intentional: add-ons do more than one thing.
   *
   * @param {string[]} categoryIds
   *   Ids from listCategories(). Unknown ids contribute nothing.
   * @param {object} [options]
   * @param {boolean} [options.detailed]
   *   True, the default, to look the add-ons up on AMO and return
   *   AddonSearchResult objects, most used first. False for identifiers only,
   *   in taxonomy order, without contacting AMO.
   * @param {number} [options.limit]
   *   How many to return. Applies to the detailed form, where AMO has ordered
   *   them by usage; identifiers come back unordered and uncapped.
   * @returns {Promise<object[]|string[]>}
   */
  async getAddonsForCategories(
    categoryIds,
    { detailed = true, limit = DEFAULT_LIMIT } = {}
  ) {
    const taxonomy = await loadTaxonomy();
    const wanted = new Set(categoryIds);
    const addonIds = new Set();

    visitLeaves(taxonomy, node => {
      if (wanted.has(node.id)) {
        for (const addonId of node.addons) {
          addonIds.add(addonId);
        }
      }
    });

    if (!detailed) {
      return [...addonIds];
    }
    if (!addonIds.size) {
      return [];
    }

    const found = await lazy.AddonRepository.getAddonsByIDs([...addonIds], {
      sort: "users",
      pageSize: AMO_PAGE_SIZE,
    });
    return limit ? found.slice(0, limit) : found;
  },

  /**
   * Test-only seam: install a fake Remote Settings client.
   *
   * @param {object} testClient
   */
  _setRemoteClientForTesting(testClient) {
    setClient(testClient);
  },

  _clearRemoteClientForTesting() {
    client = null;
    taxonomyPromise = null;
  },
};
