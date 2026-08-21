#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Turn the authored add-on search taxonomy into a Remote Settings dump.

The authored file is `{"version": ..., "categories": [...]}`. Every top-level
category becomes one record of the `addons-taxonomy` collection, so the
records array is the categories array and the code that walks the tree needs no
transformation.

The only edit made to the authored data is that categories carrying no add-ons
are dropped, along with any parent left empty by that. See docs/addon-taxonomy.md for what the taxonomy is and where it comes from.
"""

import argparse
import json
from pathlib import Path

DEFAULT_OUTPUT = (
    Path(__file__).resolve().parents[4]
    / "services"
    / "settings"
    / "dumps"
    / "main"
    / "addons-taxonomy.json"
)


def prune(node, path, dropped):
    """Return whether the node carries add-ons, dropping it from the tree if not."""
    children = node.get("children")
    if children is None:
        if node.get("addons"):
            return True
        dropped.append(path)
        return False

    node["children"] = [
        child for child in children if prune(child, f"{path}/{child['id']}", dropped)
    ]
    if node["children"]:
        return True
    dropped.append(path)
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("taxonomy", type=Path, help="the authored taxonomy JSON")
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT,
        help="where to write the dump (default: the packaged dump)",
    )
    args = parser.parse_args()

    taxonomy = json.loads(args.taxonomy.read_text(encoding="utf-8"))
    version = taxonomy["version"]

    dropped = []
    categories = [
        category
        for category in taxonomy["categories"]
        if prune(category, category["id"], dropped)
    ]
    for path in dropped:
        print(f"dropped {path}, no add-ons")

    # Derived from the source file rather than the clock, so the same input
    # always produces the same dump.
    last_modified = int(args.taxonomy.stat().st_mtime * 1000)
    for category in categories:
        category["version"] = version
        category["last_modified"] = last_modified

    changeset = {"data": categories, "timestamp": last_modified}
    args.output.write_text(
        json.dumps(changeset, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(f"wrote {len(categories)} records to {args.output}")


if __name__ == "__main__":
    main()
