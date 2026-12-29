import { Section, Points, Faq, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import refundContent from "@/content/refund.json";

type Item = { title: string; body: string };
type FaqEntryJson = { question: string; answer: string };

export default function RefundPage() {
  const content = refundContent as unknown as {
    h1: string;
    sections: { id: string; title: string; body: string; items?: Item[] }[];
    faq?: FaqEntryJson[];
  };
  const faq = content.faq ?? [];

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="about-refunds" title={content.h1} level={1}>
          {content.sections.map((section) =>
            section.items ? (
              <Section key={section.id} id={section.id} title={section.title} lead={inline(section.body)}>
                <Points
                  items={(section.items as Item[]).map((item) => ({
                    title: item.title,
                    text: item.body,
                    key: item.title,
                  }))}
                />
                <SectionTable table={sectionTable(section)} />
              </Section>
            ) : (
              <Section key={section.id} id={section.id} title={section.title}>
                <p>{inline(section.body)}</p>
                <SectionTable table={sectionTable(section)} />
              </Section>
            ),
          )}
          {faq.length ? (
            <Section id="refund-questions" title="Refund questions">
              <Faq
                items={faq.map((entry) => ({
                  question: entry.question,
                  answer: inline(entry.answer),
                }))}
              />
            </Section>
          ) : null}
          <Section id="back" title="Ready to schedule?">
            <p>
              <a className="esm-button-primary" href="/#tool">
                Make my schedule now
              </a>
            </p>
          </Section>
        </Section>
      </main>
      <SiteFooter />
    </>
  );
}
