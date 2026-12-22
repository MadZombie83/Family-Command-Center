// Fuzz target: Family Command Center outbound address guard (fast-check).
// Pure string inputs only; no DNS lookups or network requests are made.
import test from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { isBlockedOutboundAddress } from "../../server/lib/outbound.js";

const RUNS = Number(process.env.FUZZ_RUNS || 300);

test("fuzz: isBlockedOutboundAddress always returns a boolean and never throws", () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 120 }), (value) => {
      assert.equal(typeof isBlockedOutboundAddress(value), "boolean");
    }),
    { numRuns: RUNS },
  );
});

test("fuzz: metadata and link-local addresses are always blocked", () => {
  const blocked = [
    "169.254.169.254",
    "169.254.0.1",
    "168.63.129.16",
    "100.100.100.200",
    "fe80::1",
    "[fe80::1]",
    "fd00:ec2::254",
    "::ffff:169.254.169.254",
    "not-an-ip",
    "",
  ];
  for (const address of blocked) assert.equal(isBlockedOutboundAddress(address), true, address);
});

test("fuzz: ordinary public addresses stay allowed", () => {
  const allowed = ["8.8.8.8", "93.184.216.34", "203.0.114.10", "2606:2800:220:1:248:1893:25c8:1946"];
  for (const address of allowed) assert.equal(isBlockedOutboundAddress(address), false, address);
});

test("fuzz: any address in 169.254.0.0/16 is blocked", () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 65535 }), (n) => {
      const third = (n >> 8) & 255;
      const fourth = n & 255;
      assert.equal(isBlockedOutboundAddress(`169.254.${third}.${fourth}`), true);
    }),
    { numRuns: RUNS },
  );
});
