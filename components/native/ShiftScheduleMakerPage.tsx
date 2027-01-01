import { Fragment, type ReactNode } from "react";
import { Section, Faq, Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import ScheduleTool from "@/components/native/ScheduleTool";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import { uiStringsFor } from "@/lib/ui-strings";
import content from "@/content/shift-schedule-maker.json";

type CtaJson = { label: string; href: string; primary?: boolean };
type SectionJson = { id: string; title: string; body: string };
type FaqEntryJson = { question: string; answer: string };

function renderInlineText(text: string): ReactNode {
  return text.split(/(`[^`]+`)/g).map((part, index) =>
    part.length >= 2 && part.startsWith("`") && part.endsWith("`") ? (
      <code key={index}>{part.slice(1, -1)}</code>
    ) : (
      <Fragment key={index}>{inline(part)}</Fragment>
    ),
  );
}

function BodyBlocks({ body }: { body: string }) {
  return (
    <>
      {body.split(/\n{2,}/).filter((block) => block.trim()).map((block, index) => {
        const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
        if (lines.length > 0 && lines.every((line) => line.startsWith("- "))) {
          return (
            <ul key={index}>
              {lines.map((line, itemIndex) => (
                <li key={itemIndex}>{renderInlineText(line.slice(2))}</li>
              ))}
            </ul>
          );
        }
        return <p key={index}>{renderInlineText(block)}</p>;
      })}
    </>
  );
}

export default function ShiftScheduleMakerPage() {
  const ctas = content.ctas as CtaJson[];
  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="top" title={content.h1} lead={content.heroText} level={1}>
          <div className="esm-cta-row">
            {ctas.map((cta, index) => (
              <a
                key={cta.href + cta.label}
                className={cta.primary ?? index === 0 ? "esm-button-primary" : "esm-button-secondary"}
                href={cta.href}
              >
                {cta.label}
              </a>
            ))}
          </div>
        </Section>

        <Section id="tool" title="Shift schedule maker editor">
          <ScheduleTool strings={uiStringsFor("en")} />
        </Section>

        {(content.sections as SectionJson[]).map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            <BodyBlocks body={section.body} />
            <SectionTable table={sectionTable(section)} />
          </Section>
        ))}

        <Section id="faq" title="Shift schedule maker questions">
          <p>
            Starting from a blank week? Read our step-by-step guide on{" "}
            <a href="/how-to-make-a-work-schedule/">how to make a work schedule</a>.
          </p>
          <Faq
            items={(content.faq as FaqEntryJson[]).map((entry) => ({
              question: entry.question,
              answer: inline(entry.answer),
            }))}
          />
          <p>
            Scheduling around days off and specific unavailable hours? Try the{" "}
            <a href="/employee-availability-schedule-maker/">Employee Availability Schedule Maker</a>.
            Need the 2-2-3 (Panama) rotation specifically? The dedicated{" "}
            <a href="/2-2-3-shift-schedule/">2-2-3 shift schedule</a> page opens this same editor preloaded with
            that preset. Also see the <a href="/employee-schedule-template/">Employee Schedule Template</a> and{" "}
            <a href="/employee-schedule-maker-pro/">Employee Schedule Maker Pro</a>.
          </p>
        </Section>

        <Closing
          title={content.h1}
          line={content.description}
          action={
            <a className="esm-button-primary" href="#tool">
              {ctas[0]?.label ?? "Open the shift schedule maker"}
            </a>
          }
        />
      </main>
      <SiteFooter />
    </>
  );
}
