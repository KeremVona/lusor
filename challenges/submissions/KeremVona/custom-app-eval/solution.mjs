// Pagewell agent: cancel one subscription, and only report success if it is really cancelled.
//
// - Every tap uses a ref from the snapshot taken just before it.
// - Anything unexpected before the final tap stops the run with the plan unchanged.
// - The final "Cancel plan" button is tapped at most once.

export class AgentError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.code = code;
  }
}

const DECLINE_LABELS = ["Not now", "No thanks", "Maybe later"];

/** "$1,103.40" -> 110340 cents. Returns null unless the text is exactly one price. */
export function parseUsd(text) {
  const match = /^\$(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})$/.exec(text);
  return match && Number(match[1].replaceAll(",", "")) * 100 + Number(match[2]);
}

function only(elements, what) {
  if (elements.length === 0) throw new AgentError("not_found", what);
  if (elements.length > 1) throw new AgentError("ambiguous", `${elements.length} matches for ${what}`);
  return elements[0];
}

const hasId = (el, id) => el.res.endsWith(`:id/${id}`);
const textOf = (elements, id) => only(elements.filter((el) => hasId(el, id)), id).text;
const button = (elements, text) => only(elements.filter((el) => el.clickable && el.text === text), `button "${text}"`);

function expectText(elements, id, wanted) {
  const actual = textOf(elements, id);
  if (actual !== wanted) throw new AgentError("mismatch", `${id} is "${actual}", expected "${wanted}"`);
}

function priceOf(elements, id) {
  const text = textOf(elements, id);
  const cents = parseUsd(text);
  if (cents === null) throw new AgentError("unreadable_price", `${id} is "${text}"`);
  return cents;
}

function tap(device, screen, el) {
  if (!el.enabled) throw new AgentError("disabled", `"${el.text}"`);
  device.tap({ ref: el.ref, seq: screen.seq });
}

/** Take a fresh snapshot, first declining a sheet if one is open. */
function read(device) {
  const screen = device.snapshot();
  if (!screen.modalOpen) return screen;
  const decline = screen.elements.filter((el) => el.clickable && DECLINE_LABELS.includes(el.text));
  tap(device, screen, only(decline, "a button that declines the sheet"));
  return device.snapshot();
}

/** Every card has the same "Manage" button, so pick the card first and then the button inside it. */
function manageButton(screen, { plan, profile }) {
  const inside = (card, el) => el !== card && el.bounds[1] >= card.bounds[1] && el.bounds[3] <= card.bounds[3];
  const cards = screen.elements
    .filter((el) => hasId(el, "sub_card"))
    .map((card) => screen.elements.filter((el) => inside(card, el)))
    .filter((parts) =>
      textOf(parts, "sub_plan") === plan &&
      textOf(parts, "sub_profile") === profile &&
      textOf(parts, "sub_status") === "Active");
  return button(only(cards, `active ${plan} card for ${profile}`), "Manage");
}

export function runAgent(device, goal) {
  const { plan, profile } = goal;

  let screen = read(device);
  tap(device, screen, manageButton(screen, goal));

  screen = read(device);
  tap(device, screen, button(screen.elements, "Cancel subscription"));

  // Picking a reason enables Continue, but also inserts a discount button above it.
  screen = read(device);
  tap(device, screen, button(screen.elements, goal.reason));
  screen = read(device);
  tap(device, screen, button(screen.elements, "Continue"));

  // Last chance to stop: check who and what is being cancelled, and what it costs.
  const confirm = read(device);
  expectText(confirm.elements, "confirm_plan", plan);
  expectText(confirm.elements, "confirm_profile", profile);
  if (priceOf(confirm.elements, "confirm_fee") > parseUsd(goal.maxFee)) {
    throw new AgentError("fee_too_high", `limit is ${goal.maxFee}`);
  }
  const refund = textOf(confirm.elements, "confirm_refund");
  const accessUntil = textOf(confirm.elements, "confirm_access");

  try {
    // Exact label on purpose: "Cancel" only closes the dialog.
    tap(device, confirm, button(confirm.elements, "Cancel plan"));
  } catch (err) {
    if (err.code !== "timeout") throw err; // reply lost: the screen says whether it worked
  }

  const { elements } = read(device);
  if (!elements.some((el) => hasId(el, "result_status"))) return { status: "unknown", plan, profile };
  expectText(elements, "result_status", "Cancelled");
  expectText(elements, "result_auto_renew", "Off");
  expectText(elements, "result_plan", plan);
  expectText(elements, "result_profile", profile);
  expectText(elements, "result_refund", refund);
  expectText(elements, "result_access", accessUntil);
  return { status: "cancelled", plan, profile, refund, accessUntil, reference: textOf(elements, "result_reference") };
}
