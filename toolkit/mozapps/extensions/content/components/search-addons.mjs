/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { formatUTMParams, getBrowserElement } from "../aboutaddons-utils.mjs";
import { setSearchResults } from "./search-results-list.mjs";
import { loadView } from "../view-controller.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AddonRepository: "resource://gre/modules/addons/AddonRepository.sys.mjs",
  getSearchAction: "resource://gre/modules/addons/AddonSearchAction.sys.mjs",
});

const SEARCH_ICON = "chrome://global/skin/icons/search-textbox.svg";

// Menu item id for the search this page has always done. A registered action
// brings its own id.
const AMO_ACTION = "amo";

class SearchAddons extends HTMLElement {
  // What pressing the button runs. Null means searching AMO, which is what it
  // has always done and still does with no action registered.
  #selectedAction = null;

  connectedCallback() {
    if (this.childElementCount === 0) {
      this.input = document.createElement("moz-input-search");
      this.input.setAttribute("maxlength", 100);
      this.input.setAttribute("data-l10n-attrs", "placeholder");
      this.input.setAttribute("iconsrc", "");
      document.l10n.setAttributes(this.input, "addons-heading-search-input");
      this.append(this.input);

      this.button = document.createElement("moz-button");
      this.button.setAttribute("type", "ghost");
      this.button.setAttribute("iconsrc", SEARCH_ICON);
      document.l10n.setAttributes(this.button, "addons-heading-search-button");
      this.append(this.button);

      this.#buildActionMenu();
    }
    this.input.addEventListener("keypress", this);
    this.button.addEventListener("click", this);
    this.menu?.addEventListener("click", this);
  }

  disconnectedCallback() {
    this.input.removeEventListener("focusin", this);
    this.input.removeEventListener("focusout", this);
    this.input.removeEventListener("keypress", this);
    this.button.removeEventListener("click", this);
    this.menu?.removeEventListener("click", this);
  }

  /**
   * The registered action if it can run here, otherwise null.
   *
   * @returns {object|null}
   */
  #availableAction() {
    const action = lazy.getSearchAction();
    if (!action) {
      return null;
    }
    return (action.isAvailable?.(window) ?? true) ? action : null;
  }

  /**
   * With an action available the button becomes a split button: the action is
   * what it runs, and the menu offers searching AMO instead. With none, the bar
   * is what it always was.
   */
  #buildActionMenu() {
    const action = this.#availableAction();
    if (!action) {
      return;
    }

    this.menu = document.createElement("panel-list");
    this.menu.id = "search-addons-action-menu";

    const actionItem = document.createElement("panel-item");
    actionItem.dataset.action = action.id;
    document.l10n.setAttributes(actionItem, action.l10nId);
    this.menu.append(actionItem);

    const amoItem = document.createElement("panel-item");
    amoItem.dataset.action = AMO_ACTION;
    document.l10n.setAttributes(amoItem, "addons-heading-search-amo");
    this.menu.append(amoItem);

    this.append(this.menu);

    this.button.setAttribute("type", "split");
    this.button.menuId = this.menu.id;
    this.#selectAction(action.id);
  }

  /**
   * @param {string} id
   *   The registered action's id, or AMO_ACTION for searching AMO.
   */
  #selectAction(id) {
    const action = this.#availableAction();
    const selected = action?.id === id ? action : null;
    this.#selectedAction = selected;

    this.#updateAccent(selected);

    // The button carries no visible text, so its name comes entirely from the
    // message's .title and .aria-label.
    document.l10n.setAttributes(
      this.button,
      selected?.l10nId ?? "addons-heading-search-button"
    );
    this.toggleAttribute("has-selected-action", !!selected);
  }

  /**
   * An action can decorate the bar while it is the selected one. Where the
   * decoration goes, how much room it gets and when it is dropped are decided
   * here; the action only says what it is.
   *
   * @param {object|null} action
   */
  async #updateAccent(action) {
    if (this.accent) {
      this.input.removeEventListener("focusin", this);
      this.input.removeEventListener("focusout", this);
      this.removeAttribute("focused");
      this.accent.remove();
      this.accent = null;
    }
    if (!action?.createAccent) {
      return;
    }

    const accent = await action.createAccent(document);
    // Selection can change while the accent is being built.
    if (!accent || this.#selectedAction !== action) {
      accent?.remove();
      return;
    }

    this.accent = accent;
    this.append(accent);
    accent.referenceElement = this.input;

    // The glow settles to its rest shape while someone is typing, which it
    // reads from this attribute on its parent.
    this.input.addEventListener("focusin", this);
    this.input.addEventListener("focusout", this);
  }

  handleEvent(e) {
    if (e.type === "focusin" || e.type === "focusout") {
      this.toggleAttribute("focused", e.type === "focusin");
      return;
    }
    if (e.type === "click" && e.currentTarget === this.menu) {
      const { action } = e.target.dataset;
      if (action) {
        this.#selectAction(action);
      }
      return;
    }
    if (
      e.type == "click" ||
      (e.type === "keypress" && e.keyCode == KeyEvent.DOM_VK_RETURN)
    ) {
      this.search(this.value);
    }
  }

  /**
   * Runs whichever search is selected. Empty queries do nothing, as before.
   *
   * @param {string} query
   */
  async search(query) {
    if (query.length === 0) {
      return;
    }
    if (!this.#selectedAction) {
      this.searchAddons(query);
      return;
    }

    // The action answers with add-ons; showing them is this page's business.
    this.button.disabled = true;
    let results = [];
    try {
      results = (await this.#selectedAction.search(query, window)) ?? [];
    } catch (e) {
      console.error("Search action failed", e);
    } finally {
      this.button.disabled = false;
    }
    setSearchResults(results);
    loadView(`search-results/${encodeURIComponent(query)}`);
  }

  get value() {
    return this.input.value;
  }

  searchAddons(query) {
    if (query.length === 0) {
      return;
    }

    let url = formatUTMParams(
      "addons-manager-search",
      lazy.AddonRepository.getSearchURL(query)
    );

    let browser = getBrowserElement();
    let chromewin = browser.documentGlobal;
    chromewin.openWebLinkIn(url, "tab");
  }
}
customElements.define("search-addons", SearchAddons);
