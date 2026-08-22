/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { searchAddons } from "moz-src:///browser/components/aiwindow/models/addonsearch/AddonSearch.sys.mjs";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  AIWindow:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindow.sys.mjs",
  AIWindowUI:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindowUI.sys.mjs",
  ChatConversation:
    "moz-src:///browser/components/aiwindow/ui/modules/ChatConversation.sys.mjs",
  setSearchAction: "resource://gre/modules/addons/AddonSearchAction.sys.mjs",
});

ChromeUtils.defineLazyGetter(lazy, "console", () =>
  console.createInstance({
    prefix: "AddonSearch",
    maxLogLevelPref: "browser.smartwindow.addonSearch.logLevel",
  })
);

const FEATURE_PREF = "browser.smartwindow.addonSearch.enabled";

const ACTION_ID = "aisearch";

// Unresolved, for the two teams to settle.
//
// The label a person sees on the split button and in its menu lives in
// aboutAddons.ftl, so a string naming a Smart Window feature sits in an
// Add-ons Manager file. Whether that is wrong is not obvious: the Add-ons
// Manager owns how its own UI reads, and this is a label in its UI. If the
// answer is that the embedder should own it, the search bar has to accept a
// Fluent resource id from the action and pass it to
// document.l10n.addResourceIds, which is a change to the registration
// contract rather than to this file.
const ACTION_L10N_ID = "addons-heading-search-ai";

/**
 * The chrome window an about:addons page is in, which is what Smart Window's
 * availability is a property of.
 *
 * @param {Window} window The about:addons window.
 * @returns {Window|null}
 */
function chromeWindowFor(window) {
  return window.browsingContext?.topChromeWindow ?? null;
}

/**
 * Start a conversation about the results, so the explanation is somewhere the
 * person can reply to rather than a dead end.
 *
 * @param {Window} chromeWin
 * @param {string} query
 * @param {string} commentary
 */
async function openSidebarWith(chromeWin, query, commentary) {
  const conversation = new lazy.ChatConversation({
    title: `Add-on search: ${query.slice(0, 50)}`,
  });
  conversation.addUserMessage(query);
  conversation.addAssistantMessage("text", commentary);
  await lazy.AIWindow.chatStore?.updateConversation(conversation);
  await lazy.AIWindowUI.openSidebar(chromeWin, conversation);
}

// Smart Window's smartbar glow, reused to mark the search bar as being in AI
// mode. It is a content custom element, so it has to be defined in the
// about:addons document rather than in this module's global.
const GLOW_URL =
  "chrome://browser/content/aiwindow/components/smartwindow-smartbar-glow.mjs";
const GLOW_TAG = "smartwindow-smartbar-glow";

const searchAction = {
  id: ACTION_ID,
  l10nId: ACTION_L10N_ID,

  // Prototype shortcut, resolve differently before this ships.
  //
  // Loading a browser/ component into about:addons by appending a script tag
  // to someone else's document is not a mechanism, it is a way through. The
  // in-tree precedent for getting browser code into a toolkit page is a chrome
  // override, as browser/base/jar.mn does for license.html, and that is
  // probably where this should end up.
  async createAccent(document) {
    if (!document.querySelector(`script[src="${GLOW_URL}"]`)) {
      const script = document.createElement("script");
      script.type = "module";
      script.src = GLOW_URL;
      document.head.append(script);
    }
    try {
      await document.defaultView.customElements.whenDefined(GLOW_TAG);
    } catch (e) {
      lazy.console.error("The smartbar glow did not load", e);
      return null;
    }
    return document.createElement(GLOW_TAG);
  },

  // Prototype shortcut, resolve differently before this ships.
  //
  // Smart Window also needs an FxA token to run inference, and there is no
  // token here to check: getFxAccountToken is async and isAvailable is not.
  // So the button can be offered to someone signed out, and their search comes
  // back empty rather than the button being absent. Either isAvailable becomes
  // async, or the token is resolved and cached before this is asked.
  isAvailable(window) {
    // Read here rather than at registration, because this is asked each time
    // about:addons builds its search bar. Turning the feature on takes effect
    // on the next about:addons rather than the next startup.
    if (!Services.prefs.getBoolPref(FEATURE_PREF, false)) {
      return false;
    }
    const chromeWin = chromeWindowFor(window);
    return !!chromeWin && lazy.AIWindow.isAIWindowActiveAndEnabled(chromeWin);
  },

  async search(query, window) {
    const { addons, commentary } = await searchAddons(query);

    // Seeding the sidebar is a side effect of the search, not part of it.
    // Awaiting it here meant a failure to open the sidebar cost someone their
    // results, since the caller treats a rejected search as no results.
    if (commentary) {
      const chromeWin = chromeWindowFor(window);
      if (chromeWin) {
        openSidebarWith(chromeWin, query, commentary).catch(e =>
          lazy.console.error("Could not open the sidebar with the results", e)
        );
      }
    }

    return addons;
  },
};

/**
 * Tell the Add-ons Manager that AI add-on search exists. Called as Smart
 * Window initialises. Whether it can be offered is a separate question, asked
 * of the action itself each time an about:addons builds its search bar, so
 * this does not consult the feature pref.
 */
export function registerAddonSearchAction() {
  lazy.console.debug("Registered the AI add-on search action");
  lazy.setSearchAction(searchAction);
}
