import { Section, Plans, PlanCard, Faq, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import pricingContent from "@/content/pricing.json";

type FaqEntryJson = { question: string; answer: string };

type TableRow = { cells: string[] };
type SectionJson = { id: string; title: string; body: string; items?: { title: string; body: string; bullets?: string[] }[]; table?: { caption: string; columns: string[]; rows: TableRow[]; lastCheckedAt?: string } };

const proColumn = ["Up to 50", "Up to 52 weeks", "Watermark-free", "Included", "Included", "Included", "Not needed"];

export default function PricingPage() {
  const content = pricingContent;
  const sections = content.sections as SectionJson[];
  const plans = sections.find((s) => s.id === "plans");
  const comparison = sections.find((s) => s.id === "comparison");
  const faq = sections.find((s) => s.id === "faq");
  const [freeItem, proItem, proYearItem] = plans?.items ?? [];

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="plans" title={content.h1} level={1}>
          <p>{inline(content.heroText)}</p>
        </Section>

        <Section id="plans-grid" title={plans?.title} lead={inline(plans?.body)}>
          <Plans periods={{ month: "Monthly", year: "Yearly", label: "Billing period" }}>
            <PlanCard
              name={freeItem?.title}
              price="$0"
              period="no card, no sign up"
              features={freeItem?.bullets ?? [freeItem?.body]}
              action={
                <a className="esm-button-secondary" href="/#tool">
                  Start free
                </a>
              }
            />
            <PlanCard
              name={proItem?.title}
              price="$9"
              period="per month"
              terms="Billed monthly. Cancel anytime."
              featured
              billing="month"
              features={proItem?.bullets ?? [proItem?.body]}
              action={
                <a className="esm-button-primary" href="/api/pay/checkout?plan=pro" data-shipsite-checkout data-product="pro" data-shipsite-cta data-shipsite-moment="page" data-shipsite-offer="pro-monthly">
                  Choose Pro monthly — $9/month
                </a>
              }
            />
            <PlanCard
              name={proYearItem?.title}
              price="$90"
              period="per year"
              terms="$7.50/mo equivalent · save 17%. Billed once a year. Cancel anytime."
              billing="year"
              features={proYearItem?.bullets ?? [proYearItem?.body]}
              action={
                <a className="esm-button-secondary" href="/api/pay/checkout?plan=pro-annual" data-shipsite-checkout data-product="pro-annual" data-shipsite-cta data-shipsite-moment="page" data-shipsite-offer="pro-annual">
                  Choose Pro yearly — $90/year
                </a>
              }
            />
          </Plans>
          <div className="esm-plans-billing-portal ss-card" style={{ marginTop: "1.5rem", padding: "1.25rem 1.5rem" }}>
            <p style={{ marginBottom: "0.75rem" }}>
              <a href="/api/pay/portal" data-shipsite-billing-portal className="esm-button-secondary">
                Manage or cancel subscription
              </a>
            </p>
            <p>Subscribers can manage or cancel their subscription anytime via the Manage or cancel subscription link on the Pricing page (/api/pay/portal), signing in if prompted.</p>
          </div>
          <div className="esm-plans-free-cta">
            <a className="esm-button-primary" href="/#tool">
              Continue with the free tool
            </a>
            <p>
              Free scheduling for up to 5 staff and one-week previews stays open now with no sign-up.
            </p>
          </div>
          <p>
            Scheduling more than 5 staff? The same tool, ready for up to 50, is on the{" "}
            <a href="/employee-schedule-maker-pro/">Employee Schedule Maker Pro</a> page.
          </p>
        </Section>

        {comparison ? (
          <Section id={comparison.id} title={comparison.title} lead={inline(comparison.body)} band>
            <div className="ss-scroll">
              <table className="esm-table">
                <caption>
                  {comparison.table?.caption}
                  {comparison.table?.lastCheckedAt ? (
                    <>
                      {" "}
                      — checked <time dateTime={comparison.table.lastCheckedAt}>{comparison.table.lastCheckedAt}</time> on this site
                    </>
                  ) : null}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">What you get</th>
                    <th scope="col">{comparison.table?.columns[0]}</th>
                    <th scope="col">{comparison.table?.columns[1]}</th>
                  </tr>
                </thead>
                <tbody>
                  {(comparison.table?.rows ?? []).map((row, index) => (
                    <tr key={row.cells[0]}>
                      <th scope="row">{row.cells[0]}</th>
                      <td>{row.cells[1]}</td>
                      <td>{row.cells[2] ?? proColumn[index]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          <div className="esm-plans-billing-portal ss-card" style={{ marginTop: "1.5rem", padding: "1.25rem 1.5rem" }}>
            <p style={{ marginBottom: "0.75rem" }}>
              <a href="/api/pay/portal" data-shipsite-billing-portal className="esm-button-secondary">
                Manage or cancel subscription
              </a>
            </p>
            <p>Already subscribed to Pro? Manage or cancel your subscription anytime (signing in if prompted). This billing portal link stays available even while new Pro checkout is paused.</p>
          </div>
        </Section>
        ) : null}

        {faq ? (
          <Section id={faq.id} title={faq.title} lead={inline(faq.body)}>
            <Faq
              items={(content.faq as FaqEntryJson[]).map((entry) => ({
                question: entry.question,
                answer: inline(entry.answer),
              }))}
            />
          </Section>
        ) : null}
      </main>
      <SiteFooter />
    </>
  );
}
