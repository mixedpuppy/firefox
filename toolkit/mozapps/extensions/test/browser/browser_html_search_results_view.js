/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */
/* eslint max-len: ["error", 80] */

"use strict";

// A search action answers with add-ons; the Add-ons Manager renders them.

const l10nReg = L10nRegistry.getInstance();
const mockFluentSource = L10nFileSource.createMock(
  "mock-results-action-locales",
  "app",
  ["en-US"],
  "/localization/{locale}/",
  [
    {
      path: "/localization/en-US/mock-results-action-locales.ftl",
      source: `
test-results-action = Test action
  .title = Run the test action
  .aria-label = Run the test action
`,
    },
  ]
);
l10nReg.registerSources([mockFluentSource]);
registerCleanupFunction(() => {
  l10nReg.removeSources([mockFluentSource.name]);
});

const { setSearchAction } = ChromeUtils.importESModule(
  "resource://gre/modules/addons/AddonSearchAction.sys.mjs"
);

const INSTALLED_ID = "installed@test";
const NOT_INSTALLED_ID = "not-installed@test";

let gProvider;

add_setup(async function () {
  gProvider = new MockProvider();
  gProvider.createAddons([
    {
      id: INSTALLED_ID,
      name: "Already Installed",
      type: "extension",
    },
  ]);
});

function searchResult(id, name, promoted = []) {
  return {
    id,
    name,
    promoted,
    type: "extension",
    description: `What ${name} does`,
    creator: { name: "A Developer", url: "http://example.com/author" },
    icons: {},
    screenshots: [],
    averageRating: 4.5,
    dailyUsers: 1234,
    amoListingURL: `http://example.com/addon/${id}/`,
    sourceURI: Services.io.newURI(`http://example.com/${id}.xpi`),
  };
}

async function searchWith(results) {
  setSearchAction({
    id: "test-action",
    l10nId: "test-results-action",
    search: async () => results,
  });

  const win = await loadInitialView("extension");
  win.MozXULElement.insertFTLIfNeeded("mock-results-action-locales.ftl");

  const bar = win.document.querySelector("search-addons");
  bar.input.value = "block ads";

  const loaded = waitForViewLoad(win);
  bar.button.click();
  await loaded;

  return { win };
}

async function cleanUp(win) {
  setSearchAction(null);
  await closeView(win);
}

add_task(async function test_results_are_rendered_in_the_order_given() {
  const { win } = await searchWith([
    searchResult(NOT_INSTALLED_ID, "Not Installed"),
    searchResult(INSTALLED_ID, "Already Installed"),
  ]);

  const cards = win.document.querySelectorAll("recommended-addon-card");
  is(cards.length, 2, "a card for each add-on");
  Assert.deepEqual(
    Array.from(cards, card => card.addonId),
    [NOT_INSTALLED_ID, INSTALLED_ID],
    "in the order the action gave them"
  );
  is(
    cards[0].querySelector(".disco-addon-name").textContent,
    "Not Installed",
    "the name is rendered"
  );
  is(
    cards[0].querySelector(".disco-description-main").textContent,
    "What Not Installed does",
    "and the summary stands in for the editorial description"
  );

  await cleanUp(win);
});

add_task(async function test_installed_state_is_reflected() {
  const { win } = await searchWith([
    searchResult(NOT_INSTALLED_ID, "Not Installed"),
    searchResult(INSTALLED_ID, "Already Installed"),
  ]);

  const [notInstalled, installed] = win.document.querySelectorAll(
    "recommended-addon-card"
  );

  ok(
    !notInstalled.querySelector("[action='install-addon']").hidden,
    "an add-on that is not installed offers to install"
  );
  ok(
    notInstalled.querySelector("[action='manage-addon']").hidden,
    "and does not offer to manage"
  );

  ok(
    installed.querySelector("[action='install-addon']").hidden,
    "an add-on already installed does not offer to install"
  );
  ok(
    !installed.querySelector("[action='manage-addon']").hidden,
    "it offers to manage instead"
  );

  await cleanUp(win);
});

add_task(async function test_uninstalling_puts_the_install_button_back() {
  const { win } = await searchWith([
    searchResult(INSTALLED_ID, "Already Installed"),
  ]);

  const card = win.document.querySelector("recommended-addon-card");
  ok(card.querySelector("[action='install-addon']").hidden, "installed");

  const addon = await AddonManager.getAddonByID(INSTALLED_ID);
  const updated = BrowserTestUtils.waitForEvent(card, "disco-card-updated");
  await addon.uninstall();
  await updated;

  ok(
    !card.querySelector("[action='install-addon']").hidden,
    "the card offers to install again once it is gone"
  );

  gProvider.createAddons([
    { id: INSTALLED_ID, name: "Already Installed", type: "extension" },
  ]);
  await cleanUp(win);
});

add_task(async function test_nothing_found_says_so() {
  const { win } = await searchWith([]);

  ok(
    !win.document.querySelector("recommended-addon-card"),
    "no cards are rendered"
  );
  ok(
    win.document.querySelector("[data-l10n-id='addon-search-results-empty']"),
    "and the view says nothing matched"
  );

  await cleanUp(win);
});

add_task(async function test_the_sidebar_follows_the_results() {
  const { win } = await searchWith([
    searchResult(NOT_INSTALLED_ID, "Not Installed"),
  ]);

  await AboutAddonsTestUtils.waitForCategoriesUpdate(win);
  const button = AboutAddonsTestUtils.getCategoryButton(win, "search-results");
  ok(!button.hidden, "the search results category appears");
  ok(
    AboutAddonsTestUtils.isCategoryButtonSelected(win, "search-results"),
    "and is selected while the results are showing"
  );

  await cleanUp(win);
});

add_task(async function test_a_card_says_what_mozilla_says() {
  const { win } = await searchWith([
    searchResult(NOT_INSTALLED_ID, "Recommended One", [
      { category: "recommended", apps: ["firefox"] },
    ]),
    searchResult(INSTALLED_ID, "Plain One"),
  ]);

  const [recommended, plain] = win.document.querySelectorAll(
    "recommended-addon-card"
  );

  ok(
    recommended.querySelector(".addon-badge-recommended"),
    "a recommended add-on carries the badge about:addons uses elsewhere"
  );
  ok(
    !plain.querySelector(".addon-badge"),
    "an add-on in no promoted group carries none"
  );

  await cleanUp(win);
});

add_task(async function test_a_card_links_to_the_listing() {
  const { win } = await searchWith([
    searchResult(NOT_INSTALLED_ID, "Not Installed"),
  ]);

  const link = win.document.querySelector(
    "recommended-addon-card .addon-listing-link"
  );
  ok(link, "a card links to the add-on's page");
  ok(
    link.href.includes(`/addon/${NOT_INSTALLED_ID}/`),
    "at its listing rather than anywhere else"
  );
  is(link.target, "_blank", "opening in a new tab");
  is(
    link.getAttribute("data-l10n-id"),
    "addon-search-result-listing-link",
    "and it is named, since it is an icon on its own"
  );

  await cleanUp(win);
});

add_task(async function test_the_author_links_to_the_author() {
  const { win } = await searchWith([
    searchResult(NOT_INSTALLED_ID, "Not Installed"),
  ]);

  const author = win.document.querySelector(
    "recommended-addon-card .disco-addon-author a"
  );
  ok(
    author.href.includes("/author"),
    "the author's name goes to the author, not to the add-on, now that the " +
      "card has a link of its own to the add-on"
  );

  await cleanUp(win);
});

add_task(async function test_a_spotlight_add_on_is_unbadged() {
  const { win } = await searchWith([
    searchResult(NOT_INSTALLED_ID, "Spotlit", [
      { category: "spotlight", apps: ["firefox"] },
    ]),
  ]);

  ok(
    !win.document.querySelector("recommended-addon-card .addon-badge"),
    "there is no spotlight badge anywhere in the tree to show"
  );

  await cleanUp(win);
});
