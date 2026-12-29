import { Section, Plans, PlanCard, Faq, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import pricingContent from "@/content/pricing.json";

type FaqEntryJson = { question: string; answer: string };

type TableRow = { cells: string[] };
type SectionJson = { id: string; title: string; body: string; items?: { title: string; body: string; bullets?: string[] }[]; table?: { caption: string; columns: string[]; rows: TableRow[]; lastCheckedAt?: string } };

const proColumn = ["Up to 50", "Up to 52 weeks", "Watermark-free", "Included", "Included", "Included", "Not needed"];
const freeFeatures = ["Up to 5 employees", "1 week at a time", "Automatic scheduling and checks", "Print and watermarked PDF"];
const proMonthlyFeatures = ["Up to 50 employees", "Up to 52 weeks", "Watermark-free PDF and CSV export", ".ics calendar export", "Cancel anytime"];
const proYearlyFeatures = ["Up to 50 employees", "Up to 52 weeks", "Watermark-free PDF and CSV export", ".ics calendar export", "Save 17% compared with monthly"];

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
            name={freeItem?.title ?? "Free"}
            price="$0"
            period="free forever"
            terms="5 staff, 1 week at a time · no account needed"
            features={freeFeatures}
            action={<a href="/#tool" className="esm-plan-link">Open the free schedule maker</a>}
          />
          <PlanCard
            name={proItem?.title ?? "Pro Monthly"}
            price="$9"
            period="per month"
            billing="month"
            terms="Charged monthly · no free trial · cancel anytime"
            features={proMonthlyFeatures}
            action={<a href="/api/pay/checkout?plan=pro" data-shipsite-checkout data-product="pro" data-shipsite-cta data-shipsite-moment="pricing" data-shipsite-offer="pro-monthly" className="esm-plan-link">Buy Pro monthly — $9/month</a>}
          />
          <PlanCard
            name={proYearItem?.title ?? "Pro Yearly"}
            price="$7.50"
            period="per month equivalent"
            billing="year"
            terms="Billed $90 yearly · save 17% ($90 instead of $108) · no free trial · cancel anytime"
            features={proYearlyFeatures}
            action={<a href="/api/pay/checkout?plan=pro-annual" data-shipsite-checkout data-product="pro-annual" data-shipsite-cta data-shipsite-moment="pricing" data-shipsite-offer="pro-annual" className="esm-plan-link">Buy Pro yearly — $90/year</a>}
          />
        </Plans>
          <div className="esm-plans-free-cta">
            <a className="esm-button-primary" href="/#tool">
              Continue with the free tool
            </a>
            <p className="esm-note">Pro ($9/month or $90/year) adds watermark-free PDF, CSV and .ics exports for up to 50 staff across 52 weeks. The free plan covers 5 staff for one week at a time, with a small watermark on PDF.</p>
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
