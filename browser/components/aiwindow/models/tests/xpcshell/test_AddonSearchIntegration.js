/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

do_get_profile();

const { registerAddonSearchAction } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/addonsearch/Integration.sys.mjs"
);
const { getSearchAction, setSearchAction } = ChromeUtils.importESModule(
  "resource://gre/modules/addons/AddonSearchAction.sys.mjs"
);

const FEATURE_PREF = "browser.smartwindow.addonSearch.enabled";

registerCleanupFunction(() => {
  setSearchAction(null);
  Services.prefs.clearUserPref(FEATURE_PREF);
});

add_task(function test_registering_says_nothing_about_availability() {
  Services.prefs.clearUserPref(FEATURE_PREF);
  registerAddonSearchAction();

  const action = getSearchAction();
  Assert.equal(action?.id, "aisearch", "the action is registered regardless");
  Assert.equal(
    action.l10nId,
    "addons-heading-search-ai",
    "with the label about:addons will show"
  );
  Assert.equal(
    typeof action.search,
    "function",
    "and something to run when it is chosen"
  );
});

add_task(function test_nothing_is_offered_while_the_feature_is_off() {
  Services.prefs.clearUserPref(FEATURE_PREF);
  registerAddonSearchAction();

  Assert.ok(
    !getSearchAction().isAvailable({}),
    "about:addons is offered nothing while the feature is off, which is how " +
      "it ships and how every about:addons test runs"
  );
});

add_task(function test_the_pref_is_read_when_asked_not_when_registering() {
  Services.prefs.clearUserPref(FEATURE_PREF);
  registerAddonSearchAction();
  const action = getSearchAction();

  Services.prefs.setBoolPref(FEATURE_PREF, true);
  Assert.ok(
    !action.isAvailable({ browsingContext: null }),
    "turning the feature on is not enough on its own, Smart Window has to be " +
      "there too, and no restart was needed to get this far"
  );

  Services.prefs.clearUserPref(FEATURE_PREF);
});
