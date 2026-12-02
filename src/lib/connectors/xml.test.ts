/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { XmlError, childElements, childText, firstChild, parseXml } from "./xml";

// Shaped like S3's and R2's ListObjectsV2 answer.
const LIST = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>parties</Name>
  <Prefix>parties/</Prefix>
  <KeyCount>2</KeyCount>
  <MaxKeys>1000</MaxKeys>
  <IsTruncated>true</IsTruncated>
  <Contents>
    <Key>parties/a b &amp; c.jpg</Key>
    <LastModified>2026-12-01T10:00:00.000Z</LastModified>
    <ETag>&quot;9b2cf535f27731c974343645a3985328&quot;</ETag>
    <Size>48213</Size>
    <StorageClass>STANDARD</StorageClass>
  </Contents>
  <Contents>
    <Key> leading space.png</Key>
    <Size>10</Size>
  </Contents>
  <CommonPrefixes><Prefix>parties/2026/</Prefix></CommonPrefixes>
  <NextContinuationToken>1ueGcxLPRx1Tr/XYExHnhbYLgveDs2J/wm36Hy4vbOwM=</NextContinuationToken>
</ListBucketResult>`;

test("reads an S3 list: repeated children, entities, and text exactly as written", () => {
  const root = parseXml(LIST);
  assert.equal(root.name, "ListBucketResult");
  assert.equal(root.attributes.xmlns, "http://s3.amazonaws.com/doc/2006-03-01/");
  assert.equal(childText(root, "IsTruncated"), "true");
  const contents = childElements(root, "Contents");
  assert.equal(contents.length, 2);
  assert.equal(childText(contents[0], "Key"), "parties/a b & c.jpg");
  assert.equal(childText(contents[0], "ETag"), '"9b2cf535f27731c974343645a3985328"');
  assert.equal(childText(contents[1], "Key"), " leading space.png");
  assert.equal(childText(contents[1], "StorageClass"), undefined);
  assert.equal(childText(firstChild(root, "CommonPrefixes")!, "Prefix"), "parties/2026/");
  assert.equal(
    childText(root, "NextContinuationToken"),
    "1ueGcxLPRx1Tr/XYExHnhbYLgveDs2J/wm36Hy4vbOwM=",
  );
});

test("reads a multi-object delete result with its per-key errors", () => {
  const root = parseXml(
    `<DeleteResult><Deleted><Key>a.jpg</Key></Deleted><Error><Key>b.jpg</Key><Code>AccessDenied</Code><Message>Access Denied</Message></Error></DeleteResult>`,
  );
  assert.deepEqual(childElements(root, "Deleted").map((d) => childText(d, "Key")), ["a.jpg"]);
  const error = firstChild(root, "Error")!;
  assert.equal(childText(error, "Code"), "AccessDenied");
});

test("CDATA, numeric references, self-closing tags, comments and namespace prefixes", () => {
  const root = parseXml(
    `<?xml version="1.0"?><!-- note --><s3:R xmlns:s3="x"><s3:A><![CDATA[<raw> & stuff]]></s3:A><B/><C>&#65;&#x42;&#x1F600;</C></s3:R>`,
  );
  assert.equal(childText(root, "A"), "<raw> & stuff");
  assert.equal(childText(root, "B"), "");
  assert.equal(childText(root, "C"), "AB\u{1F600}");
});

test("attribute values may contain > and either quote", () => {
  const root = parseXml(`<R a="x>y" b='say "hi"'><K/></R>`);
  assert.deepEqual(root.attributes, { a: "x>y", b: 'say "hi"' });
  assert.equal(root.children.length, 1);
});

test("refuses document types and entity declarations: no XXE, no entity bombs", () => {
  assert.throws(
    () => parseXml(`<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>`),
    XmlError,
  );
  assert.throws(() => parseXml(`<!ENTITY a "b"><r/>`), XmlError);
  assert.throws(() => parseXml(`<r>&x;</r>`), /unknown entity/);
  assert.throws(() => parseXml(`<r>fish & chips</r>`), /bare "&"/);
});

test("refuses malformed documents", () => {
  assert.throws(() => parseXml(`<a><b></a></b>`), XmlError);
  assert.throws(() => parseXml(`<a><b></b>`), /never closed/);
  assert.throws(() => parseXml(`<a/><b/>`), /more than one root/);
  assert.throws(() => parseXml(`stray<a/>`), /outside the root/);
  assert.throws(() => parseXml(``), /no root/);
  assert.throws(() => parseXml(`<a b=c/>`), /malformed attributes/);
  assert.throws(() => parseXml(`<r>&#0;</r>`), /invalid character reference/);
  assert.throws(() => parseXml("<a>".repeat(70) + "</a>".repeat(70)), /nesting deeper/);
});
