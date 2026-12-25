import { Section, Faq, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import ScheduleTool from "@/components/native/ScheduleTool";
import { uiStringsFor } from "@/lib/ui-strings";
import proContent from "@/content/employee-schedule-maker-pro.json";

type SectionJson = { id: string; title: string; body: string };
type FaqEntryJson = { question: string; answer: string };

// Landing variant for the Pro search need: the same approved words, the same
// browser-local engine (ScheduleTool) embedded on the page, in the site's
// shared section system — same family as /pricing/.
export default function ProPage() {
  const content = proContent;
  const cta = content.ctas[0];
  const faqId = "faq";
  const toolId = "tool";

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="top" title={content.h1} level={1}>
          <p>{inline(content.heroText)}</p>
          {cta ? (
            <p>
              <a className="esm-button-primary" href={cta.href}>
                {cta.label}
              </a>
            </p>
          ) : null}
        </Section>

        {content.sections.map((section) => {
          const body = inline((section as SectionJson).body);
          if ((section as SectionJson).id === toolId) {
            return (
              <Section key={section.id} id={section.id} title={section.title} lead={body}>
                <ScheduleTool strings={uiStringsFor("en")} />
              </Section>
            );
          }
          if ((section as SectionJson).id === "back-to-tool") {
            return (
              <Section key={section.id} id={section.id} title={section.title} lead={body} band>
                <p>
                  <a className="esm-button-primary" href={`#${toolId}`}>
                    Back to the tool
                  </a>
                </p>
              </Section>
            );
          }
          return <Section key={section.id} id={section.id} title={section.title} lead={body} />;
        })}

        <Section id={faqId} title="Pro questions, answered">
          <Faq
            items={(content.faq as FaqEntryJson[]).map((entry) => ({
              question: entry.question,
              answer: inline(entry.answer),
            }))}
          />
        </Section>
      </main>
      <SiteFooter />
    </>
  );
}
