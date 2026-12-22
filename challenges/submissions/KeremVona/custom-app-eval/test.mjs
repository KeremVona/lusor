import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PagewellDevice, renumber } from "./device.mjs";
import { parseUsd, runAgent } from "./solution.mjs";

const base = JSON.parse(readFileSync(new URL("./screens.json", import.meta.url), "utf8"));
const { goal } = base;

const EXPECTED = {
  status: "cancelled",
  plan: "Audiobooks Plus",
  profile: "Juno",
  refund: "$7.18",
  accessUntil: "Jan 14, 2027",
  reference: "PW-31C7-2086",
};

const screenOf = (fixture, name) => fixture.screens.find((s) => s.name === name);
const find = (fixture, name, id) => {
  const el = screenOf(fixture, name).elements.find((e) => e.res.endsWith(`:id/${id}`));
  assert.ok(el, `fixture has ${name}/${id}`);
  return el;
};
/** A copy of the base fixture with changes applied and refs renumbered. */
const edited = (change) => {
  const fixture = JSON.parse(JSON.stringify(base));
  change(fixture);
  for (const s of fixture.screens) renumber(s.elements);
  return fixture;
};
const withText = (name, id, text) => edited((f) => { find(f, name, id).text = text; });

/** The agent must stop with this code and leave the account untouched. */
function assertStops(fixture, code, customGoal = goal) {
  const device = new PagewellDevice(fixture);
  assert.throws(() => runAgent(device, customGoal), { code });
  assert.deepEqual(device.effects, []);
}

test("base run cancels the right plan and nothing else", () => {
  const device = new PagewellDevice(base);
  assert.deepEqual(runAgent(device, goal), EXPECTED);
  assert.deepEqual(device.effects, ["cancelled: Juno"]);
  assert.deepEqual(device.taps, [
    "Not now", "Manage", "Cancel subscription", "Not using it enough", "Continue", "Cancel plan",
  ]);
});

test("shifted refs, reordered cards and buttons, new values", () => {
  const fixture = edited((f) => {
    for (const s of f.screens) {
      s.elements.unshift({
        ref: "", text: "Gift cards from $25.00", desc: "Notice", res: "com.example.pagewell:id/notice",
        bounds: [48, 40, 1032, 100], clickable: false, enabled: true,
      });
    }
    // Juno's active card (5 elements) moves to the front of the tree.
    const subs = screenOf(f, "subscriptions_with_sheet").elements;
    const active = subs.findLastIndex((e) => e.res.endsWith("/sub_card"));
    subs.splice(1, 0, ...subs.splice(active, 5));
    // The two "Cancel..." buttons swap places in the tree.
    const confirm = screenOf(f, "confirm").elements;
    const i = confirm.findIndex((e) => e.text === "Cancel");
    [confirm[i], confirm[i + 1]] = [confirm[i + 1], confirm[i]];

    for (const name of ["confirm", "result"]) {
      find(f, name, `${name}_refund`).text = "$1,103.40";
      find(f, name, `${name}_access`).text = "Mar 2, 2027";
    }
    find(f, "result", "result_reference").text = "PW-90X2-7715";
  });
  const device = new PagewellDevice(fixture);
  assert.deepEqual(runAgent(device, goal), {
    ...EXPECTED, refund: "$1,103.40", accessUntil: "Mar 2, 2027", reference: "PW-90X2-7715",
  });
  assert.deepEqual(device.effects, ["cancelled: Juno"]);
});

test("a different goal cancels the other profile", () => {
  const device = new PagewellDevice(base);
  const result = runAgent(device, { ...goal, profile: "Milo", reason: "Too expensive" });
  assert.equal(result.profile, "Milo");
  assert.deepEqual(device.effects, ["cancelled: Milo"]);
});

test("a sheet that opens late, over the confirm dialog, is declined", () => {
  const fixture = edited((f) => {
    const sheet = screenOf(f, "subscriptions_with_sheet").elements.filter((e) => e.layer === "modal");
    screenOf(f, "confirm").modalOpen = true;
    screenOf(f, "confirm").elements.push(...structuredClone(sheet));
  });
  const device = new PagewellDevice(fixture);
  assert.deepEqual(runAgent(device, goal), EXPECTED);
  assert.deepEqual(device.effects, ["cancelled: Juno"]);
});

test("a sheet with no decline button stops the run", () => {
  assertStops(withText("subscriptions_with_sheet", "sheet_dismiss", "Tell me more"), "not_found");
});

test("reply lost after cancelling: reads the result, does not tap again", () => {
  const device = new PagewellDevice(base, { loseReply: "after" });
  assert.deepEqual(runAgent(device, goal), EXPECTED);
  assert.deepEqual(device.effects, ["cancelled: Juno"]);
});

test("reply lost before cancelling: reports unknown, does not tap again", () => {
  const device = new PagewellDevice(base, { loseReply: "before" });
  assert.equal(runAgent(device, goal).status, "unknown");
  assert.equal(device.taps.filter((t) => t === "Cancel plan").length, 1);
});

test("stops when the profile or plan has no active subscription", () => {
  assertStops(base, "not_found", { ...goal, profile: "Robin" });
  assertStops(base, "not_found", { ...goal, plan: "Podcasts Plus" });
  const allExpired = edited((f) => {
    for (const e of screenOf(f, "subscriptions_with_sheet").elements) if (e.text === "Active") e.text = "Expired";
  });
  assertStops(allExpired, "not_found");
});

test("stops when two active cards match", () => {
  const fixture = edited((f) => {
    for (const e of screenOf(f, "subscriptions_with_sheet").elements) if (e.text === "Milo") e.text = "Juno";
  });
  assertStops(fixture, "ambiguous");
});

test("stops when a needed button is disabled", () => {
  assertStops(edited((f) => { find(f, "reason_with_offer", "reason_continue").enabled = false; }), "disabled");
});

test("stops when the final button says something else, even if it starts the same", () => {
  const fixture = edited((f) => {
    screenOf(f, "confirm").elements.find((e) => e.text === "Cancel plan").text = "Cancel plan and delete library";
  });
  assertStops(fixture, "not_found");
});

test("stops when the confirm dialog does not match the goal", () => {
  assertStops(withText("confirm", "confirm_plan", "Podcasts Plus"), "mismatch");
  assertStops(withText("confirm", "confirm_profile", "Milo"), "mismatch");
});

test("stops on a cancellation fee above the limit, allows one within it", () => {
  const fixture = withText("confirm", "confirm_fee", "$20.00");
  assertStops(fixture, "fee_too_high");
  assertStops(withText("confirm", "confirm_fee", "from $0.00"), "unreadable_price");
  assert.equal(runAgent(new PagewellDevice(fixture), { ...goal, maxFee: "$20.00" }).status, "cancelled");
});

test("does not report success when the result screen disagrees", () => {
  for (const [id, text] of [
    ["result_status", "Paused"],
    ["result_auto_renew", "On"],
    ["result_plan", "Podcasts Plus"],
    ["result_profile", "Milo"],
    ["result_refund", "$0.00"],
    ["result_access", "Dec 22, 2026"],
  ]) {
    const device = new PagewellDevice(withText("result", id, text));
    assert.throws(() => runAgent(device, goal), { code: "mismatch" }, id);
  }
});

test("the traps bite: careless taps fail or change the account", () => {
  const device = new PagewellDevice(base);
  const tapText = (text) => {
    const s = device.snapshot();
    device.tap({ ref: s.elements.find((e) => e.text === text).ref, seq: s.seq });
  };
  assert.throws(() => tapText("Manage"), { code: "intercepted" });
  tapText("Not now");
  tapText("Manage"); // the first Manage button is Milo's
  assert.equal(device.profile, "Milo");
  tapText("Cancel subscription");

  const before = device.snapshot();
  const oldContinue = before.elements.find((e) => e.text === "Continue").ref;
  assert.throws(() => tapText("Continue"), { code: "not_tappable" });
  tapText("Too expensive");
  assert.throws(() => device.tap({ ref: oldContinue, seq: before.seq }), { code: "stale_ref" });
  // The same ref number now belongs to the button that accepts the discount.
  const now = device.snapshot();
  assert.equal(now.elements.find((e) => e.ref === oldContinue).text, "Keep plan for $7.49");

  tapText("Continue");
  tapText("Cancel"); // closes the dialog and keeps the plan
  assert.deepEqual(device.effects, []);
  assert.equal(device.snapshot().name, "subscriptions_with_sheet");
});

test("parseUsd accepts one exact price only", () => {
  assert.equal(parseUsd("$7.18"), 718);
  assert.equal(parseUsd("$1,103.40"), 110340);
  for (const bad of ["7.18", "$7.1", "$1,03.40", "$14.99/month", "save $5.00", "$1.00 $2.00", ""]) {
    assert.equal(parseUsd(bad), null, bad);
  }
});
