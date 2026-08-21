/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

// The search results category is hidden until a search puts something there.
// Its view carries the query as a parameter, so the sidebar has to match it on
// the view type alone.

// PREF_UI_LASTCATEGORY comes from head.js.

function selectView(win, type, param = "") {
  win.document.dispatchEvent(
    new win.CustomEvent("view-selected", { detail: { type, param } })
  );
}

async function categoryButton(win, name) {
  await AboutAddonsTestUtils.waitForCategoriesUpdate(win);
  return AboutAddonsTestUtils.getCategoryButton(win, name);
}

add_setup(async function () {
  registerCleanupFunction(() =>
    Services.prefs.clearUserPref(PREF_UI_LASTCATEGORY)
  );
});

add_task(async function test_hidden_until_something_puts_results_there() {
  const win = await loadInitialView("extension");

  const button = await categoryButton(win, "search-results");
  ok(button, "the category exists");
  ok(button.hidden, "but nothing has put results there, so it is hidden");

  await closeView(win);
});

add_task(async function test_appears_and_is_selected_for_any_query() {
  const win = await loadInitialView("extension");

  selectView(win, "search-results", "block ads");

  const button = await categoryButton(win, "search-results");
  ok(!button.hidden, "results appear in the sidebar");
  ok(
    AboutAddonsTestUtils.isCategoryButtonSelected(win, "search-results"),
    "and the category is selected while they are showing"
  );
  ok(
    !AboutAddonsTestUtils.isCategoryButtonSelected(win, "extension"),
    "so the category we came from no longer looks selected"
  );

  await closeView(win);
});

add_task(async function test_stays_once_the_user_moves_on() {
  const win = await loadInitialView("extension");

  selectView(win, "search-results", "block ads");
  selectView(win, "list", "extension");

  const button = await categoryButton(win, "search-results");
  ok(!button.hidden, "the results are still there to go back to");
  ok(
    !AboutAddonsTestUtils.isCategoryButtonSelected(win, "search-results"),
    "but it is not the selected category any more"
  );
  ok(
    AboutAddonsTestUtils.isCategoryButtonSelected(win, "extension"),
    "the category moved to is"
  );

  await closeView(win);
});

add_task(async function test_a_search_is_not_reopened_next_time() {
  const win = await loadInitialView("extension");

  selectView(win, "list", "theme");
  is(
    Services.prefs.getStringPref(PREF_UI_LASTCATEGORY, ""),
    "addons://list/theme",
    "an ordinary category is remembered"
  );

  selectView(win, "search-results", "block ads");
  is(
    Services.prefs.getStringPref(PREF_UI_LASTCATEGORY, ""),
    "addons://list/theme",
    "a search is not, so about:addons does not reopen into stale results"
  );

  await closeView(win);
});

add_task(async function test_unrelated_parameterised_views_are_unaffected() {
  const win = await loadInitialView("extension");

  selectView(win, "list", "theme");

  // The sidebar is a Lit element, so wait for it to render before reading it.
  const button = await categoryButton(win, "search-results");
  ok(
    AboutAddonsTestUtils.isCategoryButtonSelected(win, "theme"),
    "matching on the view type does not disturb views that take a parameter"
  );
  ok(button.hidden, "and does not reveal the search results category");

  await closeView(win);
});
