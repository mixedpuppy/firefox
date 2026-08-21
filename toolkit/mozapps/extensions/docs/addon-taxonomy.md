# Add-on taxonomy

The taxonomy is a curated mapping of capability categories onto add-on
identifiers. AI add-on search classifies a plain-language query into categories
and then recommends from the add-ons those categories contain, so the taxonomy
is the only thing results can be drawn from.

It ships as the `addons-taxonomy` Remote Settings collection, which means
it can be changed without a Firefox release. The packaged dump is
`services/settings/dumps/main/addons-taxonomy.json` and it loads without
contacting the server, so nothing here needs remote configuration to build or
run.

## Record shape

One record per top-level category. A record is a category node exactly as
authored, so the records array is already the categories array and the code that
walks the tree needs no transformation:

```json
{
  "id": "privacy-security",
  "label": "Privacy & Security",
  "children": [
    {
      "id": "ad-blocking",
      "label": "Ad Blocking",
      "description": "Block ads, banners, and sponsored content on websites",
      "children": [
        {
          "id": "general-ad-blockers",
          "label": "General Ad Blockers",
          "description": "Block ads across all websites",
          "addons": ["uBlock0@raymondhill.net"]
        }
      ]
    }
  ],
  "version": "v3",
  "last_modified": 1787060758532
}
```

A node has either `children` or `addons`, never both. `version` and
`last_modified` are added when the dump is generated; everything else is
authored.

The record id is the category's own id. Remote Settings does not require record
ids to be UUIDs, as `ai-window-prompts.json` also demonstrates, so no mapping
back is needed.

Two properties of the data are deliberate and should not be tidied away:

- **Leaf descriptions read as capabilities, not as names.** The classifier is
  given the descriptions, so "Block ads across all websites" matches a
  plain-language query in a way that "General Ad Blockers" does not.
- **An add-on can appear in more than one leaf.** Add-ons frequently do more
  than one thing, and a query can reasonably reach them by more than one route.

Splitting the taxonomy into one record per top-level category rather than one
record holding the whole tree keeps sync incremental, so removing a single
add-on pushes a few KB, and keeps records small enough to edit by hand when
something has to be pulled quickly.

## Provenance

The taxonomy is authored outside this repository and the Add-ons group owns it.
It was built from listed extensions with at least 1,000 average daily users.
Selection is by usage and listing status, not by review: add-ons in promoted
groups such as Recommended have been reviewed by Mozilla, and most others have
not. Membership is not a statement that an add-on is safe or endorsed. What it
does guarantee is that results come from this curated set rather than from the
whole of AMO.

The current dump holds 21 top-level categories, 152 categories carrying add-ons,
and 2,713 distinct add-on identifiers.

## Regenerating the dump

```sh
./tools/make-taxonomy-dump.py path/to/authored-taxonomy.json
```

Run from `toolkit/mozapps/extensions/`.

The script drops categories carrying no add-ons, along with any parent left
empty by that, and reports what it dropped. It makes no other edit. The dump
timestamp is derived from the authored file's modification time rather than the
clock, so the same input always produces the same dump.

`test/xpcshell/test_AddonTaxonomyDump.js` checks that the packaged dump parses and has the shape described above.
