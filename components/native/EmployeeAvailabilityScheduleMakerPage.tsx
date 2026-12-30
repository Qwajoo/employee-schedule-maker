import { Fragment, type ReactNode } from "react";
import { Section, Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import ScheduleTool from "@/components/native/ScheduleTool";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import { availabilityStaff, sampleStaff } from "@/lib/schedule";
import { uiStringsFor } from "@/lib/ui-strings";
import content from "@/content/employee-availability-schedule-maker.json";

type SectionJson = { id: string; title: string; body: string };

function renderInlineText(text: string): ReactNode {
  return text.split(/(`[^`]+`)/g).map((part, index) =>
    part.length >= 2 && part.startsWith("`") && part.endsWith("`") ? (
      <code key={index}>{part.slice(1, -1)}</code>
    ) : (
      <Fragment key={index}>{inline(part)}</Fragment>
    ),
  );
}

function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

function isPipeTable(lines: string[]): boolean {
  return (
    lines.length >= 2 &&
    lines.every((line) => line.startsWith("|")) &&
    /^[\s|:-]+$/.test(lines[1]) &&
    lines[1].includes("-")
  );
}

function BodyBlocks({ body }: { body: string }) {
  return (
    <>
      {body.split(/\n{2,}/).filter((block) => block.trim()).map((block, index) => {
        const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
        if (isPipeTable(lines)) {
          const head = splitRow(lines[0]);
          const rows = lines.slice(2).map(splitRow);
          return (
            <div className="ss-scroll esm-section-table" key={index}>
              <table className="esm-table">
                <thead>
                  <tr>
                    {head.map((cell, cellIndex) => (
                      <th scope="col" key={cellIndex}>{renderInlineText(cell)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((cells, rowIndex) => (
                    <tr key={rowIndex}>
                      {cells.map((cell, cellIndex) =>
                        cellIndex === 0 ? (
                          <th scope="row" key={cellIndex}>{renderInlineText(cell)}</th>
                        ) : (
                          <td key={cellIndex}>{renderInlineText(cell)}</td>
                        ),
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (lines.length > 0 && lines.every((line) => line.startsWith("- "))) {
          return (
            <ul key={index}>
              {lines.map((line, itemIndex) => (
                <li key={itemIndex}>{renderInlineText(line.slice(2))}</li>
              ))}
            </ul>
          );
        }
        if (lines.length > 0 && lines.every((line) => /^\d+\.\s+/.test(line))) {
          return (
            <ol key={index}>
              {lines.map((line, itemIndex) => (
                <li key={itemIndex}>{renderInlineText(line.replace(/^\d+\.\s+/, ""))}</li>
              ))}
            </ol>
          );
        }
        return <p key={index}>{renderInlineText(block)}</p>;
      })}
    </>
  );
}

export default function EmployeeAvailabilityScheduleMakerPage() {
  const initialAvailability = availabilityStaff();
  const presets = [
    { id: "availability-five", label: "Five-person availability", staff: availabilityStaff() },
    { id: "sample-team", label: "Default sample team", staff: sampleStaff() },
  ];

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="top" title={content.h1} lead={content.heroText} level={1} />

        <Section id="tool" title="Availability schedule editor">
          <div className="esm-avail-tool">
            <ScheduleTool
              strings={uiStringsFor("en")}
              initialStaff={initialAvailability}
              presets={presets}
              enableAvailability
              persistKey="esm-availability-tool-v1"
            />
          </div>
        </Section>

        {(content.sections as SectionJson[]).map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            <BodyBlocks body={section.body} />
            <SectionTable table={sectionTable(section)} />
          </Section>
        ))}

        <Section id="related-tools" title="Related schedule tools">
          <p>
            Prefer to start from shift patterns or a weekly template? Compare the{" "}
            <a href="/shift-schedule-maker/">Shift Schedule Maker</a> and the{" "}
            <a href="/employee-schedule-template/">Employee Schedule Template</a>.
          </p>
          <p>
            <a href="#tool">Generate an availability schedule above</a>
          </p>
        </Section>

        <Closing
          title={content.h1}
          line={content.description}
          action={
            <a className="esm-button-primary" href="#tool">
              Generate Schedule
            </a>
          }
        />
      </main>
      <SiteFooter />
    </>
  );
}
