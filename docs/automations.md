# Comment-to-DM automations

Admin pages: `/admin/automations` (list), **Create**, **Edit** and details. **Configure automation** on the Reels page opens them for that post.

How a matching comment becomes a reply, and every reason it might not, is in [instagram-sending.md](instagram-sending.md).

## Main switch

The switch at the top of `/admin/automations` pauses everything. While it's off, nothing is sent, whatever the automations say. Switching it off works at once and cancels every reply that hasn't been sent. Comments that arrive meanwhile are stored, but not answered later.

The database refuses to switch it on until the test workflow has succeeded (`DK020`). It's stored as the setting `automations.enabled`.

## Keywords

Comments and keywords are compared after the same clean-up: lowercase, single spaces, no punctuation. Apostrophes disappear (`what's` equals `whats`), other punctuation separates words, and currency signs, `+` and emoji stay. The rules exist in `supabase/functions/_shared/automation/keywords.ts`, used by the app and the worker, and in the database, and a test compares the two.

| Mode       | Keyword `LINK` reacts to              | But not to    |
| ---------- | ------------------------------------- | ------------- |
| Whole word | `LINK!`, `send link please`           | `links`       |
| Exact      | `Link`, `#link`                       | `link please` |
| Contains   | `link`, `links`, `linking`, `blinked` |               |

**Conflicts.** Two active automations on one reel conflict when one of their keywords, sent as a comment, would trigger both. The second can't be activated (`DK012`). The same keyword on different reels is fine. Two automations with different keywords, such as LINK and PRICE, are allowed, although the comment `link price` would match both: then the older automation answers, because Meta allows one private reply per comment. One for this post goes before one for all posts.

## Messages

| Variable                   | Filled in with                             | Public reply |
| -------------------------- | ------------------------------------------ | ------------ |
| `{{product_name}}`         | Product name                               | yes          |
| `{{product_code}}`         | Product code                               | yes          |
| `{{price}}`                | Listed price, entered by hand              | yes          |
| `{{retailer}}`             | Retailer                                   | yes          |
| `{{affiliate_url}}`        | The approved affiliate link                | **no**       |
| `{{affiliate_disclosure}}` | Affiliate link — we may earn a commission. | yes          |

Meta's [private reply page](https://developers.facebook.com/docs/instagram-platform/private-replies) documents only `message.text`, so messages are plain text without buttons or images. Its limits:

- one private reply per comment, within 7 days;
- [1000 bytes](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api) of UTF-8 per message. The check runs on the filled-in text. `₹` takes 3 bytes and most emoji 4;
- more messages only after the person answers.

Meta documents no length limit for public replies. The form allows 2200 characters, Instagram's limit for comments.

## Before activation

A paused automation can be saved unfinished. To be active it needs:

- a post that's still on Instagram, and an active product that isn't archived;
- an affiliate link of that product that is active, not marked as broken, and **approved for Instagram DM** (`DK010`);
- no conflict with another active automation on the reel (`DK012`);
- a private reply with `{{affiliate_url}}`, no typed-in link (`DK013`) and an affiliate disclosure;
- no link in the public reply (`DK011`);
- a price, if a message uses `{{price}}`.

The codes are database rules, so they also hold outside this app. Outdated prices (checked more than 7 days ago), unverified links and closed comments only cause warnings.

Duplicates and restored automations start paused. Archiving keeps the history and frees the keywords.
