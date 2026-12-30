import { Section, Faq, inline } from "@/components/Layout";
import CheckoutAction from "@/components/CheckoutAction";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import ScheduleTool from "@/components/native/ScheduleTool";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import { uiStringsFor } from "@/lib/ui-strings";
import proContent from "@/content/employee-schedule-maker-pro.json";

type SectionJson = { id: string; title: string; body?: string };
type FaqEntryJson = { question: string; answer: string };

// Landing variant for the Pro search need: the same browser-local engine
// (ScheduleTool) sits directly below a short H1 hint, and the topic guide and
// answers follow it in the order stored in content/employee-schedule-maker-pro.json.
export default function ProPage() {
  const content = proContent;
  const cta = content.ctas.find((item) => item.href === "/pricing/") ?? content.ctas[0];
  const toolId = "tool";
  const sections = content.sections as SectionJson[];
  const embeddedToolSection = "toolSection" in content ? content.toolSection : undefined;
  const toolSection = embeddedToolSection ?? sections.find((section) => section.id === toolId);
  const middleSections = sections.filter((section) => section.id !== toolId && section.id !== "back-to-tool");
  const faqTitle = "faqTitle" in content && content.faqTitle ? content.faqTitle : "Pro questions, answered";

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="top" title={content.h1} level={1} lead={content.heroHint}>
          <p style={{ display: "flex", flexWrap: "wrap", gap: "1rem 1.5rem", alignItems: "flex-start" }}>
            <CheckoutAction planId="pro" label="Pro monthly — $9/month" comingSoonLabel="Pro monthly — $9/month (coming soon)" />
            <CheckoutAction planId="pro-annual" label="Pro annual — $90/year" comingSoonLabel="Pro annual — $90/year (coming soon)" />
          </p>
          {cta ? (
            <p>
              <a href={cta.href}>
                {cta.label}
              </a>
            </p>
          ) : null}
        </Section>

        {toolSection ? (
          <Section id={toolId} title={toolSection.title}>
            <ScheduleTool strings={uiStringsFor("en")} />
            <p>{inline(content.heroText)}</p>
            {toolSection.body ? <p>{inline(toolSection.body)}</p> : null}
            <p>
              Want a reusable starting layout to copy first? Use the{" "}
              <a href="/employee-schedule-template/">Free Weekly Employee Schedule Template</a>.
            </p>
            <p>
              Prefer preset shift patterns and one-click generation? Open the <a href="/shift-schedule-maker/">Shift Schedule Maker</a>.
            </p>
          </Section>
        ) : null}

        {middleSections.map((section) => (
          <Section key={section.id} id={section.id} title={section.title} lead={inline(section.body)}>
            <SectionTable table={sectionTable(section)} />
          </Section>
        ))}

        <Section id="faq" title={faqTitle}>
          <Faq
            items={(content.faq as FaqEntryJson[]).map((entry) => ({
              question: entry.question,
              answer: inline(entry.answer),
            }))}
          />
          <p>
            <a className="esm-button-primary" href={`#${toolId}`}>
              Back to the tool
            </a>{" "}
            <a href="/">Use the free homepage schedule maker</a>
          </p>
        </Section>
      </main>
      <SiteFooter />
    </>
  );
}
