/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */
/* eslint max-len: ["error", 80] */

"use strict";

// What the search bar does when the button is pressed, with and without an
// alternate action registered. The AMO path had no coverage before this.

// A registered action's label comes from the embedder, so register a Fluent
// source the way an embedder would.
const l10nReg = L10nRegistry.getInstance();
const mockFluentSource = L10nFileSource.createMock(
  "mock-search-action-locales",
  "app",
  ["en-US"],
  "/localization/{locale}/",
  [
    {
      path: "/localization/en-US/mock-search-action-locales.ftl",
      source: `
test-search-action = Test action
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

const TEST_ACTION_ID = "test-action";

// The test profile points the AMO search at a dummy URL with no query in it,
// so point it somewhere the query is visible and can be asserted on.
const BROWSE_URL_PREF = "extensions.getAddons.search.browseURL";
const SEARCH_URL = "http://example.com/search?terms=%TERMS%";

add_setup(async function () {
  Services.prefs.setCharPref(BROWSE_URL_PREF, SEARCH_URL);
  registerCleanupFunction(() => Services.prefs.clearUserPref(BROWSE_URL_PREF));
});

function waitForSearchTab(terms) {
  return BrowserTestUtils.waitForNewTab(gBrowser, url =>
    url.includes(`terms=${terms}`)
  );
}

async function loadSearchBar({ action } = {}) {
  // Registration is held by the Add-ons Manager, so it happens before a page
  // exists, which is the real ordering too.
  setSearchAction(action ?? null);

  const win = await loadInitialView("extension");
  win.MozXULElement.insertFTLIfNeeded("mock-search-action-locales.ftl");

  return { win, bar: win.document.querySelector("search-addons") };
}

async function cleanUp(win) {
  setSearchAction(null);
  await closeView(win);
}

function menuItem(bar, action) {
  return bar.querySelector(`panel-item[data-action="${action}"]`);
}

add_task(async function test_without_an_action_it_searches_amo() {
  const { win, bar } = await loadSearchBar();

  is(bar.button.getAttribute("type"), "ghost", "the button is not split");
  ok(!bar.querySelector("panel-list"), "and there is no menu");
  is(
    bar.button.getAttribute("data-l10n-id"),
    "addons-heading-search-button",
    "the button is named for searching AMO"
  );

  const opened = waitForSearchTab("screenshots");
  bar.input.value = "screenshots";
  bar.button.click();
  const tab = await opened;
  ok(
    tab.linkedBrowser.currentURI.spec.includes("terms=screenshots"),
    "a tab opens with the query in it"
  );
  BrowserTestUtils.removeTab(tab);

  await cleanUp(win);
});

add_task(async function test_an_empty_query_does_nothing() {
  const { win, bar } = await loadSearchBar();

  const tabsBefore = gBrowser.tabs.length;
  bar.input.value = "";
  bar.button.click();
  is(gBrowser.tabs.length, tabsBefore, "no tab opens for an empty query");

  await cleanUp(win);
});

add_task(async function test_the_action_is_offered_and_selected() {
  const searched = [];
  const { win, bar } = await loadSearchBar({
    action: {
      id: TEST_ACTION_ID,
      l10nId: "test-search-action",
      search: query => searched.push(query),
    },
  });

  is(bar.button.getAttribute("type"), "split", "the button becomes split");
  is(
    bar.button.menuId,
    bar.querySelector("panel-list").id,
    "and is wired to the menu"
  );
  ok(menuItem(bar, TEST_ACTION_ID), "the action is in the menu");
  ok(menuItem(bar, "amo"), "so is searching AMO");
  is(
    bar.button.getAttribute("data-l10n-id"),
    "test-search-action",
    "the action is selected to begin with"
  );

  bar.input.value = "block ads";
  bar.button.click();
  Assert.deepEqual(searched, ["block ads"], "pressing it runs the action");

  await cleanUp(win);
});

add_task(async function test_the_button_is_named_while_the_action_runs_it() {
  const { win, bar } = await loadSearchBar({
    action: {
      id: TEST_ACTION_ID,
      l10nId: "test-search-action",
      search: () => {},
    },
  });

  // moz-button maps title and aria-label to properties and renders them on
  // the button inside its shadow root, so the attributes do not stay on the
  // host to be read back.
  await win.document.l10n.translateFragment(bar.button);
  is(
    bar.button.ariaLabel,
    "Run the test action",
    "the button still has an accessible name with the action selected"
  );
  is(bar.button.title, "Run the test action", "and a tooltip");

  await cleanUp(win);
});

add_task(async function test_choosing_amo_switches_back() {
  const searched = [];
  const { win, bar } = await loadSearchBar({
    action: {
      id: TEST_ACTION_ID,
      l10nId: "test-search-action",
      search: query => searched.push(query),
    },
  });

  menuItem(bar, "amo").click();
  is(
    bar.button.getAttribute("data-l10n-id"),
    "addons-heading-search-button",
    "the button goes back to naming the AMO search"
  );

  const opened = waitForSearchTab("screenshots");
  bar.input.value = "screenshots";
  bar.button.click();
  const tab = await opened;
  Assert.deepEqual(searched, [], "the action was not run");
  BrowserTestUtils.removeTab(tab);

  menuItem(bar, TEST_ACTION_ID).click();
  bar.input.value = "block ads";
  bar.button.click();
  Assert.deepEqual(searched, ["block ads"], "and it can be chosen again");

  await cleanUp(win);
});

add_task(async function test_an_unavailable_action_is_not_offered() {
  const { win, bar } = await loadSearchBar({
    action: {
      id: TEST_ACTION_ID,
      l10nId: "test-search-action",
      isAvailable: () => false,
      search: () => {},
    },
  });

  is(bar.button.getAttribute("type"), "ghost", "the button is not split");
  ok(!bar.querySelector("panel-list"), "and there is no menu");

  await cleanUp(win);
});

add_task(async function test_an_action_can_decorate_the_bar() {
  let asked = 0;
  const { win, bar } = await loadSearchBar({
    action: {
      id: TEST_ACTION_ID,
      l10nId: "test-search-action",
      search: async () => [],
      createAccent: doc => {
        asked++;
        return doc.createElement("span");
      },
    },
  });

  await TestUtils.waitForCondition(
    () => bar.accent,
    "waiting for the decoration"
  );
  is(asked, 1, "the action was asked for a decoration");
  is(bar.accent.parentElement, bar, "and it was placed on the bar");
  is(
    bar.accent.referenceElement,
    bar.input,
    "pointed at the input it surrounds"
  );
  ok(bar.hasAttribute("has-selected-action"), "and the bar makes room for it");

  bar.input.dispatchEvent(new win.FocusEvent("focusin", { bubbles: true }));
  ok(bar.hasAttribute("focused"), "typing is signalled to the decoration");
  bar.input.dispatchEvent(new win.FocusEvent("focusout", { bubbles: true }));
  ok(!bar.hasAttribute("focused"), "and so is stopping");

  menuItem(bar, "amo").click();
  await TestUtils.waitForCondition(
    () => !bar.accent,
    "waiting for the decoration to go"
  );
  ok(
    !bar.hasAttribute("focused"),
    "and the bar stops signalling once it is gone"
  );

  await cleanUp(win);
});

add_task(async function test_an_action_need_not_decorate_anything() {
  const { win, bar } = await loadSearchBar({
    action: {
      id: TEST_ACTION_ID,
      l10nId: "test-search-action",
      search: async () => [],
    },
  });

  is(
    bar.accent,
    undefined,
    "no decoration is invented for an action without one"
  );

  await cleanUp(win);
});
