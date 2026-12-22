# Pagewell: cancel a subscription, and make sure it is really cancelled

## App and flow

Pagewell (`com.example.pagewell`) is a fictional audiobook app. The task: cancel the active "Audiobooks Plus" plan on Juno's profile, pay no cancellation fee, and return the refund, the access end date and the reference number.

Six screens: subscription list under an offer sheet, manage, reason, reason with a discount offer, confirm dialog, result.

Cancelling is a useful eval because the app is designed to talk the user out of it. Pausing, taking the discount, and tapping "Cancel" in the dialog all look like progress, and all leave the plan running.

## Failure modes

| Trap | Screen | What a careless agent does |
| --- | --- | --- |
| `overlay_modal` | 1 | Taps the covered list, or clears the sheet with "Switch to yearly" |
| `duplicate_label` | 1 | Taps the first of three "Manage" buttons, which cancels Milo's plan |
| `disabled_control` | 1, 3 | Picks Juno's expired card, or taps "Continue" before choosing a reason |
| `stale_ref` | 3 to 4 | Reuses the ref for "Continue". Choosing a reason inserts an offer, so `e4` becomes "Keep plan for $7.49" |
| `price_parsing` | 5 | Reports the first price ($14.99 last payment) as the refund, which is $7.18 |

One more that is not in the trap list: the dialog has both "Cancel" (closes it, plan stays) and "Cancel plan" (ends the plan).

## Agent strategy

- Each ref is used once, with the snapshot it came from.
- The card is matched by plan, profile and status, then "Manage" is found inside that card's bounds.
- Button labels must match exactly. No match, or more than one, stops the run.
- Plan, profile and fee are checked on the confirm dialog before the final tap.
- "Cancel plan" is tapped at most once. If the reply is lost, the agent reads the screen. If there is no result screen, it returns `unknown`.
- Success needs status "Cancelled", Auto-renew "Off", and the same plan, profile, refund and end date as the dialog.

## Tests

`node test.mjs` runs everything. `device.mjs` is the simulated phone. It lets wrong taps through and records what they did to the account, so tests check the outcome as well as the return value.

The shifted-ref run adds a notice with its own price to every screen, moves Juno's card to the front of the tree, swaps "Cancel" and "Cancel plan", renumbers all refs, and changes the refund, end date and reference.

Other runs cover a different profile, a late sheet over the dialog, a lost reply before and after the cancellation, ambiguous or missing cards, fees, and a wrong value in each result field.

As a check on the tests, 28 separate faults were put into `solution.mjs` one at a time (a skipped check, a wrong button, a reused snapshot). The tests failed for all 28.

## Limits

- Pagewell is invented, and nothing here ran on a real phone. Screens change only on taps, so loading and animation delays are not modeled.
- The agent knows this app's labels and view IDs. If a label changes, it stops instead of guessing.
- All names, prices, dates and codes are fictional.
