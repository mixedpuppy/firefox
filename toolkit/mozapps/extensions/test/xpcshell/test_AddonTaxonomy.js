/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

"use strict";

// AddonRepository is a global from head_addons.js.
const { AddonTaxonomy } = ChromeUtils.importESModule(
  "resource://gre/modules/addons/AddonTaxonomy.sys.mjs"
);
// Shaped like the real taxonomy: three levels, leaves carrying add-ons, a
// parent sharing an id with its only child, and an add-on in two leaves.
const TAXONOMY = [
  {
    id: "privacy-security",
    label: "Privacy & Security",
    children: [
      {
        id: "ad-blocking",
        label: "Ad Blocking",
        description: "Block ads on websites",
        children: [
          {
            id: "general-ad-blockers",
            label: "General Ad Blockers",
            description: "Block ads across all websites",
            addons: ["blocker@example.com", "shared@example.com"],
          },
        ],
      },
      {
        id: "tracker-blocking",
        label: "Tracker Blocking",
        description: "Stop sites from following you around",
        addons: ["tracker@example.com", "shared@example.com"],
      },
    ],
  },
  {
    id: "cooking",
    label: "Cooking",
    children: [
      {
        id: "cooking",
        label: "Cooking & Recipes",
        description: "Collect and scale recipes",
        addons: ["recipe@example.com"],
      },
    ],
  },
];

class FakeRemoteSettingsClient {
  getCalls = 0;
  #listeners = new Map();

  async get() {
    this.getCalls++;
    return TAXONOMY;
  }

  on(event, listener) {
    this.#listeners.set(event, listener);
  }

  emit(event) {
    this.#listeners.get(event)?.();
  }
}

function withFakeRepository(addons) {
  const original = AddonRepository.getAddonsByIDs;
  const calls = [];
  AddonRepository.getAddonsByIDs = async (ids, options) => {
    calls.push({ ids, options });
    return addons;
  };
  return {
    calls,
    restore: () => {
      AddonRepository.getAddonsByIDs = original;
    },
  };
}

registerCleanupFunction(() => AddonTaxonomy._clearRemoteClientForTesting());

add_task(async function test_categories_are_flattened_for_a_caller() {
  const fakeClient = new FakeRemoteSettingsClient();
  AddonTaxonomy._setRemoteClientForTesting(fakeClient);

  const categories = await AddonTaxonomy.listCategories();

  Assert.deepEqual(
    categories.map(category => category.id),
    ["general-ad-blockers", "tracker-blocking", "cooking"],
    "every category carrying add-ons is listed, at whatever depth"
  );
  Assert.deepEqual(
    categories.map(category => category.area),
    ["Privacy & Security", "Privacy & Security", "Cooking"],
    "each is placed under its top-level category"
  );
  Assert.equal(
    categories[0].description,
    "Block ads across all websites",
    "and carries the description a caller matches against"
  );

  AddonTaxonomy._clearRemoteClientForTesting();
});

add_task(async function test_the_taxonomy_is_read_once_until_it_syncs() {
  const fakeClient = new FakeRemoteSettingsClient();
  AddonTaxonomy._setRemoteClientForTesting(fakeClient);

  await AddonTaxonomy.listCategories();
  await AddonTaxonomy.listCategories();
  Assert.equal(fakeClient.getCalls, 1, "a second read is served from cache");

  fakeClient.emit("sync");
  await AddonTaxonomy.listCategories();
  Assert.equal(
    fakeClient.getCalls,
    2,
    "a taxonomy change is picked up without a restart"
  );

  AddonTaxonomy._clearRemoteClientForTesting();
});

add_task(async function test_a_failed_load_is_not_cached() {
  let attempts = 0;
  AddonTaxonomy._setRemoteClientForTesting({
    on() {},
    async get() {
      attempts++;
      throw new Error("no taxonomy for you");
    },
  });

  await Assert.rejects(
    AddonTaxonomy.listCategories(),
    /no taxonomy for you/,
    "the failure reaches the caller"
  );
  await Assert.rejects(
    AddonTaxonomy.listCategories(),
    /no taxonomy for you/,
    "and again"
  );
  Assert.equal(attempts, 2, "a failed load is retried");

  AddonTaxonomy._clearRemoteClientForTesting();
});

add_task(async function test_identifiers_without_contacting_amo() {
  AddonTaxonomy._setRemoteClientForTesting(new FakeRemoteSettingsClient());
  const repository = withFakeRepository([]);

  try {
    Assert.deepEqual(
      await AddonTaxonomy.getAddonsForCategories(["general-ad-blockers"], {
        detailed: false,
      }),
      ["blocker@example.com", "shared@example.com"],
      "a category answers with its add-ons"
    );
    Assert.deepEqual(
      await AddonTaxonomy.getAddonsForCategories(
        ["general-ad-blockers", "tracker-blocking"],
        { detailed: false }
      ),
      ["blocker@example.com", "shared@example.com", "tracker@example.com"],
      "an add-on in two categories is returned once"
    );
    Assert.deepEqual(
      await AddonTaxonomy.getAddonsForCategories(["cooking"], {
        detailed: false,
      }),
      ["recipe@example.com"],
      "a parent sharing an id with its child contributes nothing"
    );
    Assert.deepEqual(
      await AddonTaxonomy.getAddonsForCategories(["no-such-category"], {
        detailed: false,
      }),
      [],
      "an unknown category contributes nothing"
    );
    Assert.equal(repository.calls.length, 0, "AMO was never asked");
  } finally {
    repository.restore();
    AddonTaxonomy._clearRemoteClientForTesting();
  }
});

add_task(async function test_details_come_from_amo_most_used_first() {
  AddonTaxonomy._setRemoteClientForTesting(new FakeRemoteSettingsClient());
  const fromAmo = [
    { id: "tracker@example.com", name: "Tracker Stopper" },
    { id: "shared@example.com", name: "Shared" },
  ];
  const repository = withFakeRepository(fromAmo);

  try {
    const addons = await AddonTaxonomy.getAddonsForCategories([
      "tracker-blocking",
    ]);

    Assert.deepEqual(addons, fromAmo, "the add-ons AMO knows about come back");
    Assert.equal(repository.calls.length, 1, "AMO was asked once");
    Assert.deepEqual(
      repository.calls[0].ids,
      ["tracker@example.com", "shared@example.com"],
      "for the add-ons in that category"
    );
    Assert.equal(repository.calls[0].options.sort, "users", "most used first");
  } finally {
    repository.restore();
    AddonTaxonomy._clearRemoteClientForTesting();
  }
});

add_task(async function test_the_number_returned_is_capped() {
  AddonTaxonomy._setRemoteClientForTesting(new FakeRemoteSettingsClient());
  const repository = withFakeRepository([
    { id: "tracker@example.com" },
    { id: "shared@example.com" },
  ]);

  try {
    const addons = await AddonTaxonomy.getAddonsForCategories(
      ["tracker-blocking"],
      { limit: 1 }
    );
    Assert.equal(addons.length, 1, "only as many as asked for");
  } finally {
    repository.restore();
    AddonTaxonomy._clearRemoteClientForTesting();
  }
});
