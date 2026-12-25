# Experience (example, paste into a design agent)

Feel: calm, friendly, quick. Phone first, 360px.
Tokens: ink #1f2a27, paper #faf8f4, accent #0f6e5c, danger #a12b2b; spacing 4/8/16/24/40; radius 10; system sans, 16px body, 44px touch targets.

| Screen | Main action | Loading | Empty | Error | Success |
| --- | --- | --- | --- | --- | --- |
| Choose service | Pick one | skeleton list | "Booking is closed, call us" | retry | go to times |
| Choose time | Pick a slot | skeleton grid | "Full that day" + next free day | retry | hold starts, countdown |
| Your details | Continue | button spinner | n/a | message beside field | go to deposit |
| Deposit | Pay £10 | "Opening secure payment" | n/a | "Not charged. Try again" | Confirmed |
| Confirmed / manage | Cancel booking | skeleton | "Link no longer valid" | retry | shows refund result before and after |
| Sign in (owner) | Email me a link | spinner | n/a | same message for any email | Today |
| Today / Week | Add booking | skeleton | "Nothing booked" | banner + retry, last view kept | toast with undo |
| Customer | Export / Delete | skeleton | "No history" | retry | confirmation |

Tone: plain and short. Never blame the person.
