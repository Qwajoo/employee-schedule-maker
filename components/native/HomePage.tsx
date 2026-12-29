import { HeroTool, Section, Cards, Faq, Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import ScheduleTool from "@/components/native/ScheduleTool";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import { uiStringsFor } from "@/lib/ui-strings";
import homeContent from "@/content/home.json";

type Item = { title: string; body: string };
type Step = { title: string; body: string };
type FaqEntryJson = { question: string; answer: string };

export default function HomePage() {
  const content = homeContent;
  const section = (id: string) => content.sections.find((s) => s.id === id);
  const definition = section("schedule-maker-definition");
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

        {definition ? (
          <Section id={definition.id} title={definition.title}>
            <p>{definition.body}</p>
            <p>{(definition as { sampleSummary?: string }).sampleSummary}</p>
            <SectionTable table={sectionTable(definition)} />
          </Section>
        ) : null}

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
                Make my schedule now
              </a>
            }
          />
        ) : null}
      </main>
      <SiteFooter />
    </>
  );
}
