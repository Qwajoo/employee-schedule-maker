import { HeroTool, Section, Cards, Faq, Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import ScheduleTool from "@/components/native/ScheduleTool";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import { uiStringsFor } from "@/lib/ui-strings";
import homeContent from "@/content/home.json";

type Item = { title: string; body: string };
type Step = { title: string; body: string };
type FaqEntryJson = { question: string; answer: string };
type EditorialSectionData = {
  id: string;
  title: string;
  lead?: string;
  paragraphs?: string[];
  steps?: Step[];
  bullets?: string[];
};

const EDITORIAL_IDS = [
  "shift-building-workflow",
  "retail-roster-example",
  "restaurant-roster-example",
  "clinic-roster-example",
  "coverage-and-conflict-checks",
  "export-options-for-the-week",
];

export default function HomePage() {
  const content = homeContent;
  const section = (id: string) => content.sections.find((s) => s.id === id);
  const answerSections = [
    section("what-schedule-maker-does"),
    section("five-person-sample-week"),
    section("why-84-hours-costs-1512"),
    section("how-checks-work"),
    section("adjusting-week-for-team"),
  ].filter((s): s is NonNullable<typeof s> => Boolean(s));
  const toolSupport = section("tool-support");
  const howItWorks = section("how-it-works");
  const startNow = section("start-now");
  const editorialSections = EDITORIAL_IDS.map(section).filter(
    (s): s is NonNullable<typeof s> => Boolean(s),
  ) as unknown as EditorialSectionData[];

  return (
    <>
      <SiteHeader />
      <main id="main">
        <HeroTool
          id="tool"
          title={content.h1}
          intro={inline(content.heroText)}
        >
          <ScheduleTool strings={uiStringsFor("en")} />
        </HeroTool>

        {answerSections.map((answer) => (
          <Section key={answer.id} id={answer.id} title={answer.title}>
            {answer.body}
            {(answer as { sampleSummary?: string }).sampleSummary ? (
              <p>{(answer as { sampleSummary?: string }).sampleSummary}</p>
            ) : null}
            {sectionTable(answer) ? <SectionTable table={sectionTable(answer)} /> : null}
          </Section>
        ))}

        {toolSupport ? (
          <Section id={toolSupport.id} title={toolSupport.title} lead={inline(toolSupport.body)}>
            <Cards>
              {(toolSupport.items as Item[]).map((item) => (
                <article key={item.title} className="esm-card">
                  <h3>{item.title}</h3>
                  <p>{inline(item.body)}</p>
                </article>
              ))}
            </Cards>
            <SectionTable table={sectionTable(toolSupport)} />
            <p>
              Scheduling a larger team? See the same solver presented for bigger rosters on the{" "}
              <a href="/employee-schedule-maker-pro/">Employee Schedule Maker Pro</a> page.
            </p>
            <p>
              Planning around time off? Our{" "}
              <a href="/employee-availability-schedule-maker/">employee availability schedule maker</a>{" "}
              fits days-off and unavailable-time scheduling.
            </p>
          </Section>
        ) : null}

        {howItWorks ? (
          <Section
            id={howItWorks.id}
            title={howItWorks.title}
            lead={inline(howItWorks.body)}
            band
          >
          </Section>
        ) : null}

        {editorialSections.map((item) => (
          <Section
            key={item.id}
            id={item.id}
            title={item.title}
            lead={item.lead ? inline(item.lead) : undefined}
          >
            {(item.paragraphs ?? []).map((paragraph, index) => (
              <p key={index}>{inline(paragraph)}</p>
            ))}
            {item.steps && item.steps.length > 0 ? (
              <ol>
                {item.steps.map((step) => (
                  <li key={step.title}>
                    <strong>{step.title}</strong> {inline(step.body)}
                  </li>
                ))}
              </ol>
            ) : null}
            {item.bullets && item.bullets.length > 0 ? (
              <ul>
                {item.bullets.map((bullet, index) => (
                  <li key={index}>{inline(bullet)}</li>
                ))}
              </ul>
            ) : null}
            {sectionTable(item) ? <SectionTable table={sectionTable(item)} /> : null}
          </Section>
        ))}

        <Section id="questions" title="Questions people ask before they schedule">
          <Faq
            items={(content.faq as FaqEntryJson[]).map((entry) => ({
              question: entry.question,
              answer: inline(entry.answer),
            }))}
          />
        </Section>

        {startNow ? (
          <Closing
            id={startNow.id}
            title={startNow.title}
            line={inline(startNow.body)}
            action={
              <a className="esm-button-primary" href="#tool">
                Generate Schedule
              </a>
            }
          />
        ) : null}
      </main>
      <SiteFooter />
    </>
  );
}
