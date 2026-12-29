import { HeroTool, Section, Points, Faq, Closing, inline } from "@/components/Layout";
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
  const howItWorks = section("how-it-works");
  const workedExample = section("worked-example");
  const checksAndCost = section("checks-and-cost");
  const printAndShare = section("print-and-share");
  const whenToChoosePro = section("when-to-choose-pro");
  const manualGrids = section("manual-grids-vs-solver");
  const buildAnotherWeek = section("build-another-week");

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

        {howItWorks ? (
          <Section id={howItWorks.id} title={howItWorks.title} lead={inline(howItWorks.body)}>
            <Points
              ordered
              items={(howItWorks.steps as Step[]).map((step) => ({
                title: step.title,
                text: inline(step.body),
              }))}
            />
          </Section>
        ) : null}

        {workedExample ? (
          <Section
            id={workedExample.id}
            title={workedExample.title}
            lead={inline(workedExample.body)}
            aside={
              <time dateTime="2026-12-29">Figures checked against the live tool on 2026-12-29</time>
            }
          >
            <SectionTable table={sectionTable(workedExample)} />
          </Section>
        ) : null}

        {checksAndCost ? (
          <Section id={checksAndCost.id} title={checksAndCost.title} lead={inline(checksAndCost.body)}>
            <Points
              items={(checksAndCost.items as Item[]).map((item) => ({
                title: item.title,
                text: inline(item.body),
              }))}
            />
          </Section>
        ) : null}

        {printAndShare ? (
          <Section id={printAndShare.id} title={printAndShare.title} lead={inline(printAndShare.body)}>
            <Points
              items={(printAndShare.items as Item[]).map((item) => ({
                title: item.title,
                text: inline(item.body),
              }))}
            />
          </Section>
        ) : null}

        {whenToChoosePro ? (
          <Section
            id={whenToChoosePro.id}
            title={whenToChoosePro.title}
            lead={inline(whenToChoosePro.body)}
            band
          >
            <p>
              The limits, price and fit are laid out on the{" "}
              <a href="/employee-schedule-maker-pro/">Employee Schedule Maker Pro</a> page, with
              the <a href="/pricing/">pricing</a> for both tiers.
            </p>
          </Section>
        ) : null}

        {manualGrids ? (
          <Section id={manualGrids.id} title={manualGrids.title} lead={inline(manualGrids.body)} />
        ) : null}

        <Section id="questions" title="Questions people ask before they schedule">
          <Faq
            items={(content.faq as FaqEntryJson[]).map((entry) => ({
              question: entry.question,
              answer: inline(entry.answer),
            }))}
          />
        </Section>

        {buildAnotherWeek ? (
          <Closing
            id={buildAnotherWeek.id}
            title={buildAnotherWeek.title}
            line={inline(buildAnotherWeek.body)}
            action={
              <a className="esm-button-primary" href="#tool">
                Generate my schedule
              </a>
            }
          />
        ) : null}
      </main>
      <SiteFooter />
    </>
  );
}
