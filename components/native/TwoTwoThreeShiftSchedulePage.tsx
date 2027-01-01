import { Fragment, type ReactNode } from "react";
import { Cards, Closing, Faq, Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import ScheduleTool from "@/components/native/ScheduleTool";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import { uiStringsFor } from "@/lib/ui-strings";
import content from "@/content/2-2-3-shift-schedule.json";

type CtaJson = { label: string; href: string; primary?: boolean };
type ItemJson = { title: string; body: string };
type SectionJson = { id: string; title: string; body: string; items?: ItemJson[] };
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

// Tool-variant page for the "2-2-3 shift schedule" keyword: the same maker,
// opened on the Panama starting preset, with the approved copy verbatim in
// the shared section system. Content only — no new tool, sign-in or price.
export default function TwoTwoThreeShiftSchedulePage() {
  const ctas = content.ctas as CtaJson[];
  const sections = content.sections as SectionJson[];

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

        <Section id="tool" title="2-2-3 shift schedule editor">
          <ScheduleTool strings={uiStringsFor("en")} initialPattern="panama" />
        </Section>

        {sections.map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            <BodyBlocks body={section.body} />
            {Array.isArray(section.items) && section.items.length > 0 ? (
              <Cards>
                {section.items.map((item) => (
                  <article key={item.title} className="esm-card">
                    <h3>{item.title}</h3>
                    <p>{renderInlineText(item.body)}</p>
                  </article>
                ))}
              </Cards>
            ) : null}
            <SectionTable table={sectionTable(section)} />
          </Section>
        ))}

        <Section id="faq" title="2-2-3 shift schedule questions">
          <Faq
            items={(content.faq as FaqEntryJson[]).map((entry) => ({
              question: entry.question,
              answer: renderInlineText(entry.answer),
            }))}
          />
          <p>
            Planning a whole rota from scratch, or comparing other patterns? The{" "}
            <a href="/shift-schedule-maker/">shift schedule maker</a> holds the full editor and every preset.
          </p>
        </Section>

        <Closing
          id="closing"
          title={content.h1}
          line={content.description}
          action={
            <a className="esm-button-primary" href="#tool">
              {ctas[0]?.label ?? "Generate Schedule"}
            </a>
          }
        />
      </main>
      <SiteFooter />
    </>
  );
}
