import { Section, Points, Faq, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import termsContent from "@/content/terms.json";

type Item = { title: string; body: string };
type FaqEntryJson = { question: string; answer: string };

export default function TermsPage() {
  const content = termsContent as unknown as {
    h1: string;
    sections: { id: string; title: string; body: string; items?: Item[] }[];
    faq?: FaqEntryJson[];
  };
  const faq = content.faq ?? [];
  const responsibilities = content.sections.find((s) => s.id === "your-responsibilities");

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="about-terms" title={content.h1} level={1}>
          {content.sections
            .filter((section) => section.id !== "your-responsibilities")
            .map((section) => (
              <Section key={section.id} id={section.id} title={section.title}>
                <p>{inline(section.body)}</p>
                <SectionTable table={sectionTable(section)} />
              </Section>
            ))}
          {responsibilities ? (
            <Section id={responsibilities.id} title={responsibilities.title} lead={inline(responsibilities.body)} band>
              <Points
                items={(responsibilities.items as Item[]).map((item) => ({
                  title: item.title,
                  text: item.body,
                  key: item.title,
                }))}
              />
            </Section>
          ) : null}
          {faq.length ? (
            <Section id="terms-questions" title="Terms questions">
              <Faq
                items={faq.map((entry) => ({
                  question: entry.question,
                  answer: inline(entry.answer),
                }))}
              />
            </Section>
          ) : null}
        </Section>
      </main>
      <SiteFooter />
    </>
  );
}
