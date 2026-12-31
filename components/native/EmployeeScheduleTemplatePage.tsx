import { Faq, Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import ScheduleTool from "@/components/native/ScheduleTool";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import { uiStringsFor } from "@/lib/ui-strings";
import content from "@/content/employee-schedule-template.json";

type SectionJson = { id: string; title: string; body: string };
type FaqEntryJson = { question: string; answer: string };

function BodyBlocks({ body }: { body: string }) {
  return (
    <>
      {body.split(/\n\n+/).map((block, index) => (
        <p key={index}>{inline(block)}</p>
      ))}
    </>
  );
}

// Guide page for the weekly employee schedule template keyword: the copy
// agent's approved words verbatim, rendered in the shared section system
// with the site's existing browser-local scheduler in the family of /pricing/.
export default function EmployeeScheduleTemplatePage() {
  const sections = content.sections as SectionJson[];

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="top" title={content.h1} lead={content.heroText} level={1}>
          <div className="esm-cta-row">
            {content.ctas.map((cta) => (
              <p key={cta.href}>
                <a className={cta.primary ? "esm-button-primary" : "esm-button-secondary"} href={cta.href}>
                  {cta.label}
                </a>
              </p>
            ))}
          </div>
        </Section>

        <Section id="tool" title="Weekly schedule template editor">
          <ScheduleTool strings={uiStringsFor("en")} />
        </Section>

        {sections.map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            <BodyBlocks body={section.body} />
            <SectionTable table={sectionTable(section)} />
          </Section>
        ))}

        <Section id="faq" title="Template questions, answered">
          <p>
            Planning around days off and specific unavailable hours? Try the{" "}
            <a href="/employee-availability-schedule-maker/">Employee Availability Schedule Maker</a>.
            Working with rotating shift patterns instead? Try the <a href="/shift-schedule-maker/">shift schedule maker</a>.
            Starting from a blank week? Read our step-by-step guide on{" "}
            <a href="/how-to-make-a-work-schedule/">how to make a work schedule</a>.
          </p>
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
