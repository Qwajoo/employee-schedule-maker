import { HeroTool, Section, Cards, Faq, Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import ScheduleTool from "@/components/native/ScheduleTool";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import { uiStringsFor } from "@/lib/ui-strings";
import homeContent from "@/content/home.json";

type Item = { title: string; body: string };
type Step = { title: string; body: string };
type FaqEntryJson = { question: string; answer: string };

function Prose({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n{2,}/).filter((block) => block.trim()).map((block, i) => {
        const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
        if (lines.length > 1 && lines.every((line) => line.startsWith("- "))) {
          return (
            <ul key={i}>
              {lines.map((line, j) => (
                <li key={j}>{inline(line.slice(2))}</li>
              ))}
            </ul>
          );
        }
        return <p key={i}>{inline(block)}</p>;
      })}
    </>
  );
}

export default function HomePage({ route }: { route?: { lastModified?: string } } = {}) {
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
            <Prose text={answer.body} />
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
            {(howItWorks as { details?: string }).details ? (
              <Prose text={(howItWorks as { details?: string }).details ?? ""} />
            ) : null}
          </Section>
        ) : null}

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
      <SiteFooter lastUpdated={route?.lastModified} />
    </>
  );
}
