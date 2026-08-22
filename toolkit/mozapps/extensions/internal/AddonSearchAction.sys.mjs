/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * An alternate way of running a search, supplied by the application embedding
 * the Add-ons Manager. With one registered, about:addons offers it alongside
 * searching AMO; with none it behaves as it always has.
 *
 * @typedef {object} SearchAction
 * @property {string} id
 *   Stable identifier for the action.
 * @property {string} l10nId
 *   Fluent id for the action's label. The message needs a value, used where
 *   the action is offered in a menu, and .title and .aria-label attributes,
 *   used by the search button while the action is selected, which has no
 *   visible text of its own to name it:
 *
 *     my-action = Ask AI
 *         .title = Ask AI
 *         .aria-label = Ask AI
 *
 *   Making the resource available to the page is the embedder's job, as
 *   browser_html_embedder_hook.js does for add-on card messages.
 * @property {(window: Window) => boolean} [isAvailable]
 *   Whether the action can run in this window, asked each time it matters.
 *   Omit it if the action is always available.
 * @property {(document: Document) => Promise<Element|null>} [createAccent]
 *   Optionally answers with an element to decorate the search bar with while
 *   this action is selected. The Add-ons Manager decides whether to ask, where
 *   it goes, what space it gets and when it is dropped; the embedder decides
 *   only what the thing is.
 * @property {(query: string, window: Window) => Promise<object[]>} search
 *   Runs the search and answers with the add-ons to show, as
 *   AddonSearchResult objects. How they look and where they are shown is the
 *   Add-ons Manager's business.
 */

let searchAction = null;

/**
 * Register the alternate search action, replacing any previous one. Pass null
 * or nothing to clear it. about:addons reads this as it builds, so registering
 * before a page is opened is enough; there is nothing to register into.
 *
 * @param {SearchAction} [action]
 */
export function setSearchAction(action) {
  searchAction = action ?? null;
}

/**
 * @returns {SearchAction|null}
 */
export function getSearchAction() {
  return searchAction;
}
