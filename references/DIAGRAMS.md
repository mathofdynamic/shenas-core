# Diagrams and charts

Diagrams are fenced text blocks. `shenas check` parses every one (rule C08) with `scripts/lib/diagrams.mjs`, the same parser the Shenas platform renders them with, so a block that passes here renders there. Without a renderer they stay readable as plain text, which is what AI readers see.

Examples use Persian labels; write labels in the KB's language. Node ids are always Latin.

## When to use which

| Situation | Block | Typical places |
| :--- | :--- | :--- |
| A process with steps and decisions (if/else, retries, failure paths) | `flow` | , generation pipelines, onboarding, publishing |
| Statuses and what moves between them (a lifecycle / state machine) | `flow` (one node per status) | job, payment, subscription, crawl, invite statuses |
| How parts of the system call each other, in order | `sequence` | payment and gateway, webhooks, assistant ↔ server ↔ provider, MCP, OAuth |
| Comparing a few **fixed** numbers (limits, sizes, durations, counts) | `bars` | file size limits, max items per plan, timeouts |
| How a fixed number grows with something ordered (duration, resolution, tier, step) | `chart` `line` / `area` | video cost per second, price per resolution, retry back-off |
| Several items compared across the same categories | `chart` `column` | model prices at 1K/2K/4K, plan limits per tier |
| Parts of one whole (fixed shares that add up) | `chart` `donut` (2–5 parts) or `column` `stacked: yes` | split of a fixed price, plan contents |
| Parts of a whole that change across ordered steps | `chart` `stream` | cost made of parts across tiers or durations |
| Relative size of many items at once (6–14), where the order matters more than exact gaps | `chart` `bubble` | context windows, model price spread |
| The 2–6 headline numbers a page is about | `stats` | sign-up credit, conversion rates, key limits, retention days |

Do **not** add one when a short numbered list or a table already says everything, and never chart runtime-configured
values (prices set in the admin panel, DB rows): there are no numbers to chart, only a mechanism. Prefer one strong
diagram per page over several weak ones; at most 2–3 per page. Place it right after the text it illustrates
(usually inside  or , never as a replacement for that text. User-guide diagrams show only what
the user sees and does: no endpoints, services or code names.

## `flow`: process, decision or lifecycle

````
```flow
title: ساخت تصویر از درخواست تا نتیجه
send: کاربر «ساخت» را می‌زند {start}
check: موجودی اعتبار کافی است؟ {decision}
hold: رزرو اعتبار
run: اجرای مدل نزد ارائه‌دهنده {ext}
done: تسویه و نمایش نتیجه {good}
fail: پیام «موجودی کافی نیست» {bad}
send -> check
check -> hold : بله
check -> fail : خیر
hold -> run -> done
run --> hold : تلاش دوباره
```
````

- Nodes first: `id: label {tags}`. `id` is Latin (`[A-Za-z][\w-]*`); the label is Persian and may contain `` `code` ``
  and `**bold**`. Every node used in an edge must be defined.
- Edges: `a -> b`, chains `a -> b -> c`, a label on a single hop `a -> b : label`. `-->` draws a dashed edge
  (optional, async, retry, "later").
- The layout is automatic, top to bottom; loops (back edges) are drawn around the side. Declaration order guides
  left/right placement.
- Tags: `start`, `end` (entry/exit), `decision` (a question; end the label with «؟»), `good` (success), `bad`
  (failure/error), `warn`, `ext` (external service: fal, Zarinpal, OpenAI…), `data` (database/storage), `muted`
  (secondary), `accent`.
- Keep it to about 4–14 nodes and short labels (≤ ~6 words). Split a bigger process into two diagrams.

## `sequence`: who talks to whom, in order

````
```sequence
title: پرداخت بسته
user: کاربر
dash: داشبورد
server: سرور
zp: زرین‌پال {ext}
user -> dash: «خرید بسته»
dash -> server: `POST /payment/request`
note server: رزرو کد تخفیف و ثبت `PaymentAttempt`
server --> dash: نشانی درگاه
server -> server: `processPaymentAttempt`
```
````

- Participants first (`id: label {ext|data|accent|muted}`), at least two; they are laid out right to left in that order.
- Messages: `a -> b: text` (call), `a --> b: text` (reply/response, dashed), `a -> a: text` (internal step).
  Messages are numbered automatically, so the prose can say «در گام ۳».
- `note a: text` or `note a, b: text` (spanning) for what happens inside a participant.
- Keep it to about 3–6 participants and ≤ ~16 messages.

## `bars`: comparing fixed numbers

````
```bars
title: نمونهٔ ساختگی (عددها واقعی نیستند)
unit: مگابایت
پایگاه دانش: 20
پیوست پشتیبانی: 10 {muted}
تصویر ورودی استودیو: 25 {accent}
note: در صفحهٔ واقعی بنویسید عدد از کجای کد آمده است.
```
````

- Rows `label: number {tag}` (Latin or Persian digits). Optional `title:`, `unit:`, `note:` lines.
- Tags: `accent`, `good`, `bad`, `warn`, `muted`. Only for values fixed in code, with the same unit on every row.

## `chart`: interactive analytic charts

A renderer (such as the Shenas platform) draws it as live SVG: animated entrance, hover
crosshair and tooltip, a legend that hides/shows series, keyboard arrows, and a «جدول» button that shows the same
numbers as a table (also what screen readers and no-JS readers get). Categories run right to left.

````
```chart
type: area
title: نمونهٔ ساختگی: هزینه بر حسب مدت (عددها واقعی نیستند)
unit: اعتبار
x: ۵ ثانیه | ۱۰ ثانیه | ۱۵ ثانیه
مدل الف: 300 | 600 | 900
مدل ب: 450 | 900 | -
note: در صفحهٔ واقعی بنویسید عددها از کدام جدول همین صفحه آمده‌اند.
```
````

- `type:` one of `line`, `area`, `column`, `donut`, `stream`, `bubble`. `title:` is required and says what is
  plotted, not a conclusion. Optional `unit:` (shown in the caption, tooltip and table) and `note:`.
- **Series types** (`line`, `area`, `column`, `stream`): `x: a | b | c` (2+ category labels, short), then one line per
  series `name: v | v | v` with exactly one value per category; `-` means "no value" (a gap; not allowed in `stream`).
  At most **5 series** (the palette has five validated colours). `column` takes `stacked: yes` for parts of a whole.
  `stream` needs 2+ series whose sum is meaningful (it draws the total as the ribbon's thickness).
- **Item types** (`donut`, `bubble`): one line per item `name: value` (positive). `donut` 2–5 parts that add up to a
  real whole; `bubble` up to 14 items (area ∝ value; exact values live in the tooltip and table).
- Names may contain `` `code` ``/`**bold**` (shown as plain text in the chart). Digits may be Latin or Persian.
- Use `line` when the points are a sequence and the shape matters, `area` for one or two series where the amount
  matters, `column` for separate categories. Never two units in one chart (no dual axes): make two charts.

## `stats`: headline numbers

````
```stats
title: عددهای کلیدی اعتبار (نمونهٔ ساختگی)
اعتبار هدیه: 500 واحد | یک‌بار، هنگام ساخت حساب {accent}
مهلت سطل بازیافت: 30 روز | سپس حذف دائمی {warn}
```
````

- One tile per line: `label: number [unit words] | caption {tag}`; caption and tag are optional. 2–6 tiles; `title:`
  and `note:` optional. Tags: `accent` (the headline, gradient), `good`, `bad`, `warn` (a status dot).
- Numbers count up when the tiles scroll into view. Use it at the top of a section or page for the few numbers the
  reader should remember; it does not replace the table that has all the numbers.

## Numbers in charts: the rules

- **Only numbers fixed in code** (constants, price tables, limits, timers), and each one must also be in the page
  text or a table on the same page. Never chart runtime/admin/DB values, estimates, or invented sample data.
- Prices shown as examples on a page («نمونه‌اند، نه فهرست کامل») can be charted with the same caveat in `note:`.
- One strong chart per idea; a page with a big price table usually deserves one `stats` block plus one or two
  charts, not a chart per row. User-guide charts use the user's words (اعتبار, ثانیه, کیفیت), never code names.

Every diagram's facts must be in the page text too and traceable to the code, the same as any other claim.
