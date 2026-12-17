# Dashboard, analytics and earnings

Admin pages: `/admin/dashboard`, `/admin/analytics` and `/admin/earnings`. Every number comes from the database. Where there is no data, the pages say so instead of showing 0% or sample numbers.

## Periods and time

Timestamps are stored in UTC (`timestamptz`). Reports count whole days in India time (Asia/Kolkata): "Today" starts at 00:00 IST, which is 18:30 UTC the day before. The filters are Today, Last 7 days, Last 30 days (both include today) and a custom range of up to 366 days. One day is charted by the hour, anything longer by the day.

The filter doesn't change the "Right now" cards on the dashboard: they show the current state.

## What is counted

| Number                   | Meaning                                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Received comments        | Comment events from Instagram, by arrival time. Not the account's own comments or Meta's dashboard tests   |
| Matched comments         | Comments with a keyword of an active automation, whatever happened to the reply                            |
| Accepted private replies | Meta returned a message ID                                                                                 |
| Failed replies           | Private replies that Meta refused or that were given up. Cancelled and expired ones don't count            |
| Pending messages         | Private and public replies that are waiting or being sent right now                                        |
| Synchronized reels       | Posts that Instagram lists as reels and that were still there at the last sync                             |
| Keyword match rate       | Matched ÷ received comments                                                                                |
| API acceptance rate      | Accepted ÷ finished private replies (accepted, failed, or without a clear answer)                          |
| Failure rate             | Failed ÷ the same total                                                                                    |
| Click-through rate       | Views of product pages with a shopping click ÷ all views of product pages. Clicks on the list have no view |

**Accepted is not delivered or read.** Meta doesn't tell the app either, so no page may say so.

Clicks on links in Instagram messages are not tracked. Doing that would need a redirect or a changed link, which needs each program's permission first.

## Counting shop clicks

Off by default. Switch it on under **Settings → Public product page**, where you confirm for each listed program that its terms permit it. It works only while the public page is on.

- The buttons keep the exact affiliate URL and open it directly: no redirect and no added parameters.
- A small script tells `/api/shop-events` that a product page was viewed or a button used: the product code and the kind of event, nothing else.
- The database keeps one number per product, hour and kind of event. No IP address, browser, referrer, cookie or ID is stored or logged.
- Browsers that send Do Not Track or Global Privacy Control aren't counted, nor are known bots.
- The privacy policy describes the counting while it is on.

The numbers are approximate. Blocked scripts and "open in new tab" from a long press are missed, and someone determined could inflate them, because nothing that identifies a visitor is kept. If the traffic justifies it, add a rate limit for `/api/shop-events` at the host or firewall.

## After old rows are deleted

Comment events are deleted after 30 days and finished messages after 90 ([settings](instagram-webhook.md)). Before a row goes, a trigger adds it to `analytics_counts`, which holds numbers per hour, reel or product without personal data. Reports add both, so old periods stay complete.

## Earnings

DealKhoj doesn't see orders and never calculates a commission. Entries come from you:

- **Add entry**: one commission, copied from a program's report.
- **Import CSV**: up to 1,000 rows, all or nothing. Columns: `date`, `program`, `status`, `amount`, `reference` and optionally `note`. Dates are `2026-12-05` or day first, `05/12/2026`. Importing a known `reference` of the same program updates that entry, for example from pending to confirmed.

| Status    | Meaning                          |
| --------- | -------------------------------- |
| Estimated | Not yet recorded by the program  |
| Pending   | Recorded, can still be cancelled |
| Confirmed | Approved, not yet paid out       |
| Paid      | Paid out to you                  |

The four are never added up, because they are stages of the same money. Amounts are in rupees. A negative amount is a commission that was taken back.

No affiliate reporting API is connected. Connect one only if it is official and your account is authorised for it. It could then write through `import_earnings()`.

## Database functions

Migration `20261229000000_analytics.sql`. All of them aggregate in SQL and run with the admin's rights, so others get nothing.

| Function                                                | Returns                                          |
| ------------------------------------------------------- | ------------------------------------------------ |
| `analytics_snapshot()`                                  | The "Right now" cards                            |
| `analytics_series(from, to)`                            | All counts per hour or day, including empty ones |
| `analytics_top_products(from, to, sort, limit, offset)` | Products by accepted replies or clicks           |
| `analytics_top_reels(from, to, limit, offset)`          | Posts by matched comments                        |
| `earnings_totals(from, to, program)`                    | One row per commission status                    |
| `import_earnings(rows)`                                 | Adds or updates entries                          |
| `record_shop_event(code, event)`                        | Service role only: adds one to a counter         |
