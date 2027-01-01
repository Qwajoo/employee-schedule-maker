# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
- 2026-12-26 · The /api/_site/events writer must answer 503 storage_unavailable when env.DB is not bound, never 204 — a silent 204 hides the missing D1 binding. — why: QA's tool-smoke run failed on the old 204-and-drop writer once event storage was missing; the owner-accounts "Events" rule and the repair brief require a failure there. (from run_35a0ef91-e69)

## Product decisions
- 2026-12-30 · Employee Schedule Maker's Waffo Store ID is STO_1G2ta6ivtHp0LDO9FGgRfQ (set as WAFFO_STORE_ID in wrangler.toml [vars], [env.preview.vars], and [env.production.vars]). — why: Owner instruction recorded the site's own Waffo store so products and checkout are made and looked up only in this store. [seen 2×] (from run_1da3eb13-b6d)
- 2026-12-25 · Employee Schedule Maker 的既定设计体系：荧光黄 #FFD95A 整屏底色（"荧光笔"签名）、白色工具卡 #FFFFFF、墨蓝文字 #1F2B3B、主按钮蓝 #2B4C7E、检查绿 #0F766E、结果网格中已排班次用高亮黄 #FFCE4F 块标记；字体 Anybody（标题）+ Onest（正文）；签名图形是七列周条带（logo）与条形 E（monogram）。 — why: 设计契约已通过 check_design 校验（2026-12-29），建站阶段须沿用同一 token 体系保证跨页一致；首页草稿已存于设计阶段（self_check 通过，仅一条 390 宽下班表网格横向滚动的 advisory，属有界滚动容器内的允许做法）。 (from run_e3c26637-15b-design)

## Open issues
- 2026-12-31 · QA keeps finding: commerce:site-payment-redirect: the buyer stayed on the pricing page instead of reaching Waffo's hosted checkout (HTTP 200) — Trace the selected buy control, its sign-in return and the response that kep — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_79c66a0c-867-infra-qa)
- 2026-12-31 · QA keeps finding: site-outcome:payment-webhook: POST /api/pay/webhook answered 503 to a order.completed event with a wrong signature: that is the route failing, not a refusal (the provider would retry it). Check the sign — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_2c486ec6-399-infra-qa)
- 2026-12-27 · Keep Pro annual at $69/year (monthly $9, no trial); do not change page copy to $90 to satisfy QA B1 price-shown-not-charged. The stale contract tier `pro-annual.price_usd: 90` in .shipsite/plan/pricing.md contradicts its — why: Owner decisions O1/O5/O6/O13 and offer-decisions.md explicitly set $69/year and reject $90/year. Checkout is paused and PLAN_CATALOG already charges 69; QA B1 compared the page to the unfrozen 90 in pricing.md's tiers JSON. Handed off to platform rather than r (from run_c05b9314-0b5)
- 2026-12-26 · Contact storage (B1) is blocked by Cloudflare D1 capacity: the account holds 10 D1 databases (none belongs to employeeschedulemaker) and `wrangler d1 create` answers "You have reached the maximum number of D1 databases f — why: Verified 2026-12-26: `npx wrangler d1 list` = 10 DBs (reference-checker, finance-resume-checker, song-key-bpm-finder, bank-statement-converter each x2, faceratiotest, cleantimer-db), all inspected for tables and none is this site's; `npx wrangler d1 create emp (from run_1c3a6723-9ca)

## Lessons
- 2027-01-01 · Waffo GraphQL: subscriptionProductVersions(productId:) is the only reliable read for unpublished drafts — subscriptionProduct(id:) returns null for them and the store list/count omits them; a versions query with an inval — why: Turn 5's probe queried a nonexistent `status` field on SubscriptionProductVersion, got data:null, and misread two existing eligible drafts as absent, steering turn 6 toward creating duplicate products instead of first-publishing; the create script's own guard  (from run_ce5a373b-5e4)
- 2026-12-29 · 构建排班首页时，手机页眉必须允许链接换行或收进抽屉（禁止 nowrap 撑出 555px），并显式编写 .ss-primary:disabled 与 [aria-disabled="true"] 的灰蓝底墨蓝字规则（未就绪文案 Add staff to generate）。 — why: 本轮唯一一次 render_draft 在 390px 宽实测出页眉横向溢出与品牌被挤出屏幕，控件表里主按钮未就绪格因缺 CSS 落回浏览器默认灰。 (from run_3fad722b-ac9-design)
