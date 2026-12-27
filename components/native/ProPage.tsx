import { Section, Faq, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import ScheduleTool from "@/components/native/ScheduleTool";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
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
  const sections = content.sections as SectionJson[];
  const toolSection = sections.find((section) => section.id === toolId);
  const backToTool = sections.find((section) => section.id === "back-to-tool");
  const middleSections = sections.filter((section) => section.id !== toolId && section.id !== "back-to-tool");

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="top" title={content.h1} level={1}>
          {cta ? (
            <p>
              <a className="esm-button-primary" href={cta.href}>
                {cta.label}
              </a>
            </p>
          ) : null}
        </Section>

        {toolSection ? (
          <Section id={toolId} title={toolSection.title}>
            <ScheduleTool strings={uiStringsFor("en")} />
            <p>{inline(content.heroText)}</p>
            <p>{inline(toolSection.body)}</p>
            <p>
              Want a reusable starting layout to copy first? Use the{" "}
              <a href="/employee-schedule-template/">Free Weekly Employee Schedule Template</a>.
            </p>
          </Section>
        ) : null}

        {middleSections.map((section) => (
          <Section key={section.id} id={section.id} title={section.title} lead={inline(section.body)}>
            <SectionTable table={sectionTable(section)} />
          </Section>
        ))}

        <Section id={faqId} title="Pro questions, answered">
          <Faq
            items={(content.faq as FaqEntryJson[]).map((entry) => ({
              question: entry.question,
              answer: inline(entry.answer),
            }))}
          />
        </Section>

        {backToTool ? (
          <Section id={backToTool.id} title={backToTool.title} lead={inline(backToTool.body)} band>
            <p>
              <a className="esm-button-primary" href={`#${toolId}`}>
                Generate Schedule
              </a>
            </p>
          </Section>
        ) : null}
      </main>
      <SiteFooter />
    </>
  );
}
