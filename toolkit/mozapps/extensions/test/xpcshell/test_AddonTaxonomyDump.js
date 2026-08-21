/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// The taxonomy is the only source add-on search can recommend from, and the
// code that walks it reads the records as authored, so the packaged dump has to
// parse and keep its shape.

const DUMP_URL = "resource://app/defaults/settings/main/addons-taxonomy.json";

function checkCategory(node, path) {
  Assert.equal(typeof node.id, "string", `${path} has an id`);
  Assert.equal(typeof node.label, "string", `${path} has a label`);

  if (node.children) {
    Assert.ok(!node.addons, `${path} does not carry both children and add-ons`);
    Assert.greater(node.children.length, 0, `${path} has children`);
    let addons = 0;
    for (const child of node.children) {
      addons += checkCategory(child, `${path}/${child.id}`);
    }
    return addons;
  }

  Assert.greater(
    node.description?.length ?? 0,
    0,
    `${path} has a description for the classifier to match against`
  );
  Assert.ok(Array.isArray(node.addons), `${path} has an add-on list`);
  Assert.greater(node.addons.length, 0, `${path} has add-ons`);
  for (const addon of node.addons) {
    Assert.equal(typeof addon, "string", `${path} add-on is an identifier`);
  }
  return node.addons.length;
}

add_task(async function test_taxonomy_dump_is_packaged_and_parses() {
  const response = await fetch(DUMP_URL);
  Assert.ok(response.ok, "the taxonomy dump is packaged");

  const { data, timestamp } = await response.json();

  Assert.ok(
    Number.isInteger(timestamp),
    "the changeset timestamp is an integer"
  );
  Assert.ok(Array.isArray(data), "the changeset holds a list of records");
  Assert.greater(data.length, 0, "the changeset is not empty");

  const ids = new Set();
  let addons = 0;
  for (const record of data) {
    Assert.ok(!ids.has(record.id), `record ${record.id} has a unique id`);
    ids.add(record.id);
    Assert.lessOrEqual(
      record.last_modified,
      timestamp,
      `record ${record.id} is not newer than the changeset`
    );
    addons += checkCategory(record, record.id);
  }

  Assert.greater(addons, 0, "the taxonomy has add-ons to recommend");
});
