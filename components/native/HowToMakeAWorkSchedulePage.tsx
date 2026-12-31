import { Fragment, type ReactNode } from "react";
import { Cards, Faq, Section, Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import content from "@/content/how-to-make-a-work-schedule.json";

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

// Guide page for the "how to make a work schedule" keyword: the copy agent's
// approved words verbatim, rendered in the shared section system in the same
// family as /employee-schedule-template/ with the live scheduler embedded.
export default function HowToMakeAWorkSchedulePage() {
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

        <Section id="tool" title="Work schedule editor">
          <p>
            The editor lives on the home page, pre-filled with the five-person example this guide walks through —
            each step below maps to a live input, the Monday–Sunday grid and the checks and totals.
          </p>
          <div className="esm-cta-row">
            <a className="esm-button-primary" href="/#tool">
              {ctas[0]?.label ?? "Make my work schedule"}
            </a>
          </div>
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

        <Section id="faq" title="Work schedule questions">
          <p>
            Want a ready-made weekly grid? Start from the <a href="/employee-schedule-template/">Employee Schedule Template</a>,{" "}
            or compare patterns with the <a href="/shift-schedule-maker/">shift schedule maker</a>.
          </p>
          <Faq
            items={(content.faq as FaqEntryJson[]).map((entry) => ({
              question: entry.question,
              answer: renderInlineText(entry.answer),
            }))}
          />
        </Section>

        <Closing
          title={content.h1}
          line={content.description}
          action={
            <a className="esm-button-primary" href="#tool">
              {ctas[0]?.label ?? "Make my work schedule"}
            </a>
          }
        />
      </main>
      <SiteFooter />
    </>
  );
}
