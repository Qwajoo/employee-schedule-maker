import { Section, Plans, PlanCard, Faq, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import pricingContent from "@/content/pricing.json";

type FaqEntryJson = { question: string; answer: string };

type TableRow = { cells: string[] };
type SectionJson = { id: string; title: string; body: string; items?: { title: string; body: string }[]; table?: { caption: string; columns: string[]; rows: TableRow[]; lastCheckedAt?: string } };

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
              features={[freeItem?.body]}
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
              terms="First 14 days free, then $9 a month. Cancel anytime."
              featured
              billing="month"
              features={[proItem?.body]}
              action={
                <a
                  className="esm-button-secondary"
                  href="mailto:hello@employeeschedulemaker.app?subject=Pro%20plan"
                >
                  Ask us about Pro
                </a>
              }
            />
            <PlanCard
              name={proYearItem?.title}
              price="$90"
              period="per year"
              terms="$7.50/mo equivalent · save 17%. Same 14 days free, then $90 a year. Cancel anytime."
              billing="year"
              features={[proYearItem?.body]}
              action={
                <a
                  className="esm-button-secondary"
                  href="mailto:hello@employeeschedulemaker.app?subject=Pro%20plan%20(yearly)"
                >
                  Ask us about Pro yearly
                </a>
              }
            />
          </Plans>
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
                      <td>{proColumn[index]}</td>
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
