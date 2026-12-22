// Simulated phone for the Pagewell fixture.
// Wrong taps are allowed and have real consequences, recorded in `effects`,
// so a test can check what happened to the account and not only what the agent said.

export class DeviceError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.code = code;
  }
}

const clone = (value) => JSON.parse(JSON.stringify(value));
const idOf = (el) => el.res.split(":id/")[1];

export function renumber(elements) {
  elements.forEach((el, i) => { el.ref = `e${i}`; });
}

export class PagewellDevice {
  /** loseReply: "before" or "after" the final tap takes effect. */
  constructor(fixture, { loseReply = null } = {}) {
    this.screens = clone(fixture.screens);
    this.loseReply = loseReply;
    this.seq = 0;
    this.profile = null;
    this.effects = [];
    this.taps = [];
    this.show("subscriptions_with_sheet");
  }

  /** Every screen change gets a new seq, which invalidates all earlier refs. */
  show(name) {
    this.current = clone(this.screens.find((s) => s.name === name));
    if (this.profile && this.profile !== this.fixtureProfile()) {
      for (const el of this.current.elements) {
        if (/^(manage|confirm|result)_profile$/.test(idOf(el))) el.text = this.profile;
      }
    }
    this.seq += 1;
  }

  fixtureProfile() {
    const manage = this.screens.find((s) => s.name === "manage");
    return manage.elements.find((el) => idOf(el) === "manage_profile").text;
  }

  closeSheet() {
    this.current.modalOpen = false;
    this.current.elements = this.current.elements.filter((el) => el.layer !== "modal");
    renumber(this.current.elements);
    this.seq += 1;
  }

  snapshot() {
    return clone({ ...this.current, seq: this.seq });
  }

  tap({ ref, seq }) {
    if (seq !== this.seq) throw new DeviceError("stale_ref", `${ref} is from seq ${seq}, now ${this.seq}`);
    const el = this.current.elements.find((e) => e.ref === ref);
    if (!el) throw new DeviceError("stale_ref", `${ref} is not on screen`);
    if (this.current.modalOpen && el.layer !== "modal") throw new DeviceError("intercepted", `sheet covers "${el.text}"`);
    if (!el.clickable || !el.enabled) throw new DeviceError("not_tappable", `"${el.text}"`);
    this.taps.push(el.text);

    switch (idOf(el)) {
      case "sheet_accept":
        this.effects.push("switched to yearly");
        return this.closeSheet();
      case "sheet_dismiss":
        return this.closeSheet();
      case "sub_manage":
        this.profile = this.profileOnCard(el);
        return this.show("manage");
      case "manage_action":
        return el.text === "Pause plan" ? this.finish("paused") : this.show("reason");
      case "reason_option":
        this.show("reason_with_offer"); // the offer pushes Continue to a new ref
        for (const e of this.current.elements) if ("selected" in e) e.selected = e.text === el.text;
        return undefined;
      case "offer_accept":
        return this.finish("discounted");
      case "reason_continue":
        return this.show("confirm");
      case "dialog_button":
        if (el.text === "Cancel") return this.show("subscriptions_with_sheet"); // closes the dialog, plan stays
        return el.text === "Cancel plan" ? this.finish("cancelled") : this.finish("paused");
      case "resubscribe":
        return this.finish("resubscribed");
      default:
        throw new DeviceError("not_tappable", `"${el.text}"`);
    }
  }

  profileOnCard(button) {
    const [, top, , bottom] = button.bounds;
    return this.current.elements.find((el) => idOf(el) === "sub_profile" && this.current.elements.some((card) =>
      idOf(card) === "sub_card" && card.bounds[1] <= top && card.bounds[3] >= bottom &&
      card.bounds[1] <= el.bounds[1] && card.bounds[3] >= el.bounds[3])).text;
  }

  finish(effect) {
    if (this.loseReply !== "before") {
      this.effects.push(`${effect}: ${this.profile}`);
      this.show("result");
      if (effect !== "cancelled") {
        this.current.elements.find((el) => idOf(el) === "result_status").text = effect;
      }
    }
    if (this.loseReply) throw new DeviceError("timeout", "no reply to the tap");
  }
}
