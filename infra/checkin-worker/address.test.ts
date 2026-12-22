/** What a limit per address counts by: the Worker's and the PHP's answer to the same address. */
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addressNet } from "./ctx";

const CASES: Array<[string, string]> = [
  ["192.0.2.1", "192.0.2.1"],
  ["", ""],
  ["unknown", "unknown"],
  ["2001:db8:1:2:3:4:5:6", "20010db800010002/64"],
  ["2001:db8:1:2:ffff::9", "20010db800010002/64"],
  ["2001:DB8:1:2::", "20010db800010002/64"],
  ["2001:db8::1", "20010db800000000/64"],
  ["::1", "0000000000000000/64"],
  ["::ffff:192.0.2.1", "192.0.2.1"],
  ["::ffff:c000:201", "192.0.2.1"],
  ["2001:db8:::1", "2001:db8:::1"],
  ["1:2:3:4:5:6:7:8:9", "1:2:3:4:5:6:7:8:9"],
];

test("an IPv6 address counts by its network, an IPv4 address as it is", () => {
  for (const [given, net] of CASES) expect(addressNet(given), given).toBe(net);
});

test("the PHP says the same", () => {
  const dir = mkdtempSync(join(tmpdir(), "net-"));
  const lib = join(import.meta.dir, "..", "blackark-checkin", "checkin");
  writeFileSync(
    join(dir, "run.php"),
    `<?php
$code = file_get_contents($argv[1] . '/lib.php');
preg_match('/function ark_address_net.*?\\n}\\n/s', $code, $found);
eval($found[0]);
echo json_encode(array_map('ark_address_net', json_decode($argv[2], true)), JSON_UNESCAPED_SLASHES);
`,
  );
  const run = spawnSync(
    "php",
    [join(dir, "run.php"), lib, JSON.stringify(CASES.map(([given]) => given))],
    { encoding: "utf8" },
  );
  rmSync(dir, { recursive: true });
  expect(JSON.parse(run.stdout)).toEqual(CASES.map(([, net]) => net));
});
