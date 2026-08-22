/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

"use strict";

const { getSearchAction, setSearchAction } = ChromeUtils.importESModule(
  "resource://gre/modules/addons/AddonSearchAction.sys.mjs"
);

function action(id) {
  return { id, l10nId: `test-${id}`, search: async () => [] };
}

registerCleanupFunction(() => setSearchAction(null));

add_task(function test_register_replace_and_clear() {
  Assert.equal(getSearchAction(), null, "nothing is registered to begin with");

  const first = action("first");
  setSearchAction(first);
  Assert.equal(getSearchAction(), first, "the action is registered");

  const second = action("second");
  setSearchAction(second);
  Assert.equal(getSearchAction(), second, "registering again replaces it");

  setSearchAction(null);
  Assert.equal(getSearchAction(), null, "null clears it");

  setSearchAction(first);
  setSearchAction();
  Assert.equal(getSearchAction(), null, "so does passing nothing");
});
