/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Tools.sys.mjs reaches AIWindowConstants, which reads the profile directory
// while loading.
do_get_profile();

const { FIND_ADDONS, FIND_ADDONS_PREF, TOOLS, toolFns, toolsConfig } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs"
  );
const { filterFeatureGatedTools } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Chat.sys.mjs"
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

registerCleanupFunction(() => Services.prefs.clearUserPref(FIND_ADDONS_PREF));

const CATEGORIES = [
  {
    id: "tracker-blocking",
    label: "Tracker Blocking",
    description: "Stop sites from following you around",
    area: "Privacy & Security",
  },
];

const FOUND = [
  {
    id: "tracker@example.com",
    name: "Tracker Stopper",
    description: "Blocks trackers",
    dailyUsers: 90000,
    averageRating: 4.5,
    amoListingURL: "https://addons.mozilla.org/addon/tracker-stopper/",
    promoted: [{ category: "recommended", apps: ["firefox"] }],
  },
];

add_task(function test_tool_is_registered() {
  Assert.ok(TOOLS.includes(FIND_ADDONS), "TOOLS contains find_addons");
  Assert.ok(
    toolsConfig.some(tool => tool.function.name === FIND_ADDONS),
    "the model is given a schema for it"
  );
});

add_task(function test_tool_is_offered_only_when_the_pref_is_on() {
  const offered = () =>
    filterFeatureGatedTools(structuredClone(toolsConfig)).some(
      tool => tool.function?.name === FIND_ADDONS
    );

  Services.prefs.setBoolPref(FIND_ADDONS_PREF, false);
  Assert.ok(!offered(), "the tool is withheld while the feature is off");

  Services.prefs.setBoolPref(FIND_ADDONS_PREF, true);
  Assert.ok(offered(), "the tool is offered once the feature is on");

  Services.prefs.clearUserPref(FIND_ADDONS_PREF);
  Assert.ok(!offered(), "the feature ships off");
});

add_task(async function test_tool_returns_plain_data_and_records_the_urls() {
  const sb = sinon.createSandbox();

  sb.stub(AddonTaxonomy, "listCategories").resolves(CATEGORIES);
  sb.stub(AddonTaxonomy, "getAddonsForCategories").resolves(FOUND);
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
  run.onCall(0).resolves({
    finalOutput: JSON.stringify({ category_ids: ["tracker-blocking"] }),
  });
  run.onCall(1).resolves({
    finalOutput: JSON.stringify({
      addon_ids: ["tracker@example.com"],
      commentary: "Try Tracker Stopper first.",
    }),
  });
  sb.stub(openAIEngine, "build").resolves({ run });
  sb.stub(openAIEngine, "getFxAccountToken").resolves(null);

  const seenUrls = new Set();
  const conversation = {
    addSeenUrls: urls => urls.forEach(u => seenUrls.add(u)),
  };

  try {
    const result = await toolFns.findAddons(
      { query: "stop sites following me around" },
      conversation
    );

    Assert.deepEqual(
      result.addons,
      [
        {
          name: "Tracker Stopper",
          summary: "Blocks trackers",
          url: "https://addons.mozilla.org/addon/tracker-stopper/",
          daily_users: 90000,
          rating: 4.5,
          mozilla_promoted_groups: ["recommended"],
        },
      ],
      "the tool returns plain fields, the AMO listing as the only url, and " +
        "which promoted groups the add-on is in rather than merely that it is"
    );
    Assert.equal(
      result.commentary,
      "Try Tracker Stopper first.",
      "the explanation is passed on for the assistant to use"
    );
    Assert.ok(
      result.constraint.includes("only the add-ons listed here"),
      "the result tells the model not to recommend from its own knowledge"
    );
    Assert.deepEqual(
      [...seenUrls],
      ["https://addons.mozilla.org/addon/tracker-stopper/"],
      "the AMO listing is registered so a link to it renders"
    );
  } finally {
    clearPromptsClient();
    sb.restore();
  }
});

add_task(async function test_a_failed_lookup_still_forbids_improvising() {
  const sb = sinon.createSandbox();
  sb.stub(AddonTaxonomy, "listCategories").rejects(
    new Error("no taxonomy for you")
  );

  try {
    const result = await toolFns.findAddons(
      { query: "block ads" },
      { addSeenUrls: () => {} }
    );

    Assert.deepEqual(result.addons, [], "nothing is offered");
    Assert.equal(result.commentary, "", "there is no explanation to give");
    Assert.ok(
      result.constraint.includes("never ones from your own knowledge"),
      "the model is still told not to fall back on what it knows"
    );
  } finally {
    sb.restore();
  }
});
