/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { searchAddons } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/addonsearch/AddonSearch.sys.mjs"
);
const { AddonTaxonomy } = ChromeUtils.importESModule(
  "resource://gre/modules/addons/AddonTaxonomy.sys.mjs"
);
const {
  FEATURE_MAJOR_VERSIONS,
  MODEL_FEATURES,
  openAIEngine,
  _setRemoteClientForTesting: setPromptsClient,
  _clearRemoteClientForTesting: clearPromptsClient,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

// The Add-ons Manager answers questions about the taxonomy; the pipeline only
// asks. Stub the two questions rather than a Remote Settings client and AMO.
const CATEGORIES = [
  {
    id: "tracker-blocking",
    label: "Tracker Blocking",
    description: "Stop sites from following you around",
    area: "Privacy & Security",
  },
  {
    id: "coupons",
    label: "Coupons",
    description: "Find discount codes while shopping",
    area: "Shopping & Finance",
  },
];

function addon(id, name, dailyUsers, promoted = []) {
  return {
    id,
    name,
    description: "Does a thing",
    dailyUsers,
    averageRating: 4.5,
    updateDate: new Date(Date.UTC(2026, 0, 1)),
    creationDate: new Date(Date.UTC(2019, 5, 30)),
    promoted,
  };
}

const CANDIDATES = [
  addon("tracker@example.com", "Tracker Stopper", 90000, [
    { category: "recommended", apps: ["firefox", "android"] },
  ]),
  addon("privacy@example.com", "Privacy Guard", 40000, [
    // Promoted, but not for this application, and in a group we do not weigh.
    { category: "spotlight", apps: ["android"] },
    { category: "notable", apps: ["firefox"] },
  ]),
];

function systemPromptOf(call) {
  return call.args[0].args.find(message => message.role === "system").content;
}

/**
 * Stubs everything the pipeline reaches outside itself: the taxonomy
 * collection, the prompts collection that buildConversation resolves chat
 * against, the engine, and AMO.
 *
 * @param {object[]} runResults - One engine reply per inference call, in order.
 * @returns {{sb: object, engine: object, getAddonsByIDs: object}}
 */
function setup(runResults) {
  const sb = sinon.createSandbox();

  sb.stub(AddonTaxonomy, "listCategories").resolves(CATEGORIES);
  const getAddons = sb
    .stub(AddonTaxonomy, "getAddonsForCategories")
    .resolves(CANDIDATES);
  setPromptsClient({
    get: sb.stub().resolves([
      {
        feature: MODEL_FEATURES.CHAT,
        version: `${FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]}.0`,
        model: "generic",
        is_default: true,
        parameters: {},
        service_type: "ai",
        purpose: "chat",
        prompts: "You are a helpful assistant.",
      },
    ]),
  });

  const run = sb.stub();
  runResults.forEach((result, call) =>
    run.onCall(call).resolves({ finalOutput: JSON.stringify(result) })
  );

  const engine = { run };
  sb.stub(openAIEngine, "build").resolves(engine);
  sb.stub(openAIEngine, "getFxAccountToken").resolves(null);

  return { sb, engine, getAddons };
}

function teardown(sb) {
  clearPromptsClient();
  sb.restore();
}

add_task(async function test_classify_then_curate() {
  const { sb, engine, getAddons } = setup([
    { category_ids: ["tracker-blocking"] },
    {
      addon_ids: ["privacy@example.com", "tracker@example.com"],
      commentary: "Privacy Guard is the one to try first.",
    },
  ]);

  try {
    const result = await searchAddons("stop sites following me around");

    Assert.deepEqual(
      result.categoryIds,
      ["tracker-blocking"],
      "the matched category is reported"
    );
    Assert.deepEqual(
      result.addons.map(a => a.name),
      ["Privacy Guard", "Tracker Stopper"],
      "add-ons come back in the order curation chose, not the order AMO gave"
    );
    Assert.equal(
      result.commentary,
      "Privacy Guard is the one to try first.",
      "the explanation is carried through"
    );

    Assert.deepEqual(
      getAddons.firstCall.args[0],
      ["tracker-blocking"],
      "the Add-ons Manager is asked for the matched category"
    );
    Assert.equal(engine.run.callCount, 2, "one classify and one curate call");
  } finally {
    teardown(sb);
  }
});

add_task(async function test_candidates_carry_standing_signals() {
  const { sb, engine } = setup([
    { category_ids: ["tracker-blocking"] },
    { addon_ids: ["tracker@example.com"], commentary: "One pick." },
  ]);

  try {
    await searchAddons("stop trackers");

    const prompt = systemPromptOf(engine.run.secondCall);

    Assert.ok(
      prompt.includes(
        "tracker@example.com: Tracker Stopper. Does a thing (90000 daily users, rated 4.5 out of 5, updated 2026-01-01, first published 2019-06-30, Mozilla promoted: recommended)"
      ),
      "usage, rating, age and promotion are all offered to curation"
    );
    // The prompt explains what the groups mean in prose, capitalised. The
    // candidates themselves must use AMO's ids, since a display name is
    // English and the answer is written in the reader's language.
    const candidates = prompt.slice(prompt.indexOf("Candidates:"));
    Assert.ok(
      !/Recommended|Spotlight|By Firefox/.test(candidates),
      "a candidate names its group by AMO's id, not by a display name"
    );
    Assert.ok(
      prompt.includes("Privacy Guard") &&
        !prompt.match(/Privacy Guard[^\n]*Mozilla promoted/),
      "a promotion for another application, or in a group we do not weigh, does not count"
    );
    Assert.ok(
      prompt.includes(
        `the user's configured language (${Services.locale.appLocaleAsBCP47})`
      ),
      "the explanation is asked for in the reader's language"
    );
  } finally {
    teardown(sb);
  }
});

add_task(async function test_invented_add_on_ids_are_dropped() {
  const { sb } = setup([
    { category_ids: ["tracker-blocking"] },
    {
      addon_ids: ["tracker@example.com", "invented@example.com"],
      commentary: "Two picks.",
    },
  ]);

  try {
    const result = await searchAddons("stop trackers");

    Assert.deepEqual(
      result.addons.map(a => a.id),
      ["tracker@example.com"],
      "an add-on the model invented is not recommended"
    );
  } finally {
    teardown(sb);
  }
});

add_task(async function test_invented_categories_are_dropped() {
  const { sb, engine, getAddons } = setup([
    { category_ids: ["no-such-category"] },
  ]);

  try {
    const result = await searchAddons("something nothing covers");

    Assert.deepEqual(result.categoryIds, [], "no category is reported");
    Assert.deepEqual(result.addons, [], "nothing is recommended");
    Assert.equal(result.commentary, "", "there is no explanation to give");
    Assert.ok(getAddons.notCalled, "no add-ons are asked for");
    Assert.equal(engine.run.callCount, 1, "curation is not attempted");
  } finally {
    teardown(sb);
  }
});

add_task(async function test_no_candidates_in_those_categories() {
  const { sb, engine, getAddons } = setup([{ category_ids: ["coupons"] }]);
  getAddons.resolves([]);

  try {
    const result = await searchAddons("find me discount codes");

    Assert.deepEqual(
      result.categoryIds,
      ["coupons"],
      "the matched category is still reported"
    );
    Assert.deepEqual(result.addons, [], "nothing is recommended");
    Assert.equal(engine.run.callCount, 1, "curation is not attempted");
  } finally {
    teardown(sb);
  }
});

add_task(async function test_unparsable_reply_recommends_nothing() {
  // No replies configured, so the engine returns nothing to parse.
  const { sb } = setup([]);

  try {
    const result = await searchAddons("anything");

    Assert.deepEqual(
      result.addons,
      [],
      "a reply that will not parse recommends nothing rather than throwing"
    );
  } finally {
    teardown(sb);
  }
});
