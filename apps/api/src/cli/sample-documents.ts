import { mkdirSync, writeFileSync } from "node:fs";
import type { CaseDocument, OnboardingCase } from "@onboarding/contracts";
import { ORIGINALS_DIR } from "../original-documents.ts";
import { loadSampleCases } from "../sample-cases.ts";

/**
 * `pnpm sample-documents` draws the invented "original" document files of the sample cases.
 * The files are saved in Git, so this is needed only after changing the sample cases.
 */

const FONT = `font-family="Helvetica, Arial, sans-serif"`;
const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const date = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso)) : "");

const text = (x: number, y: number, value: string | null, size = 24, extra = "") => `<text x="${x}" y="${y}" font-size="${size}" ${extra}>${escape(value ?? "")}</text>`;
const field = (x: number, y: number, label: string, value: string | null) => text(x, y, label.toUpperCase(), 15, `fill="#5d6675" letter-spacing="1"`) + text(x, y + 34, value, 27, `font-weight="600"`);
const lines = (x: number, y: number, values: string[], size = 24, gap = 38) => values.map((v, i) => text(x, y + i * gap, v, size)).join("");

function wrap(value: string, width: number): string[] {
  const rows = [""];
  for (const word of value.split(" ")) {
    const row = `${rows.at(-1)} ${word}`.trim();
    if (row.length > width) rows.push(word);
    else rows[rows.length - 1] = row;
  }
  return rows;
}

function page(width: number, height: number, content: string): string {
  const mark = `<g opacity=".09" font-size="92" font-weight="800" text-anchor="middle" transform="translate(${width / 2} ${height / 2}) rotate(-28)"><text>SYNTHETIC SPECIMEN</text></g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" ${FONT} fill="#18202c"><rect width="${width}" height="${height}" fill="#fff"/>${content}${mark}</svg>\n`;
}

function identityCard(c: OnboardingCase, d: CaseDocument): string {
  const note = d.notes
    ? `<rect x="60" y="585" width="880" height="125" rx="8" fill="#fffbe6" stroke="#c9b458"/>${text(80, 617, "NOTE ON THE DOCUMENT", 15, `fill="#5d6675"`)}${lines(80, 648, wrap(d.notes, 82), 20, 27)}`
    : "";
  return page(1000, d.notes ? 830 : 720, `
<rect width="1000" height="120" fill="#23406f"/>${text(60, 60, `REPUBLIC OF ${c.customer.nationality.replace(/(ian|ean)$/, "ia").toUpperCase()}`, 32, `fill="#fff" font-weight="700" letter-spacing="2"`)}${text(60, 94, "National identity document", 21, `fill="#d7e2f5"`)}
<rect x="60" y="165" width="270" height="345" rx="10" fill="#dfe5ee"/><circle cx="195" cy="295" r="66" fill="#a9b5c6"/><path d="M85 510c5-95 50-135 110-135s105 40 110 135z" fill="#a9b5c6"/>
${field(380, 190, "Full name", d.holderName)}${field(380, 280, "Date of birth", date(d.dateOfBirth))}${field(700, 280, "Nationality", c.customer.nationality)}
${field(380, 370, "Document number", c.identity.documentNumber)}${field(380, 460, "Date of issue", date(d.issuedOn))}${field(700, 460, "Date of expiry", date(d.expiresOn))}${note}
<g font-family="Courier, monospace">${text(60, d.notes ? 780 : 640, `ID<${c.identity.documentNumber}`.padEnd(44, "<"), 30)}</g>`);
}

const letterhead = (name: string, line: string, colour: string) => `<rect width="1000" height="18" fill="${colour}"/>${text(80, 110, name, 40, `font-weight="700" fill="${colour}"`)}${text(80, 146, line, 20, `fill="#5d6675"`)}<path d="M80 180h840" stroke="#cfd5df" stroke-width="2"/>`;
const notes = (d: CaseDocument) => (d.notes ? lines(80, 1180, wrap(`Note: ${d.notes}`, 78), 21, 30) : "");

function utilityBill(_: OnboardingCase, d: CaseDocument): string {
  const charges = [["Standing charge", "14.20"], ["Water used", "31.65"], ["Waste water", "22.10"]];
  return page(1000, 1414, `${letterhead("Clearbrook Water", "Household water bill", "#17707f")}
${lines(80, 260, [d.holderName ?? "", ...(d.address ?? "").split(", ")], 27, 40)}${field(620, 250, "Bill date", date(d.issuedOn))}${field(620, 340, "Customer number", "SYN-204418")}
${text(80, 560, "Your bill", 32, `font-weight="700"`)}
${charges.map(([name, amount], i) => `${text(80, 630 + i * 58, name!, 25)}${text(920, 630 + i * 58, amount!, 25, `text-anchor="end"`)}<path d="M80 ${650 + i * 58}h840" stroke="#e3e7ee" stroke-width="2"/>`).join("")}
${text(80, 820, "Total to pay", 28, `font-weight="700"`)}${text(920, 820, "67.95", 28, `font-weight="700" text-anchor="end"`)}
${lines(80, 940, ["This bill is for the address shown above.", "Please pay within 21 days."], 23)}${notes(d)}`);
}

function employmentLetter(c: OnboardingCase, d: CaseDocument): string {
  const body = `This letter confirms that ${d.holderName ?? "the person named above"} is employed by ${d.employerName ?? "our company"}${c.employment.occupation ? ` as ${/^[aeiou]/i.test(c.employment.occupation) ? "an" : "a"} ${c.employment.occupation.toLowerCase()}` : ""}. The position is permanent and full time.`;
  return page(1000, 1414, `${letterhead(d.employerName ?? "", "Human Resources", "#4b3a8f")}
${text(80, 260, date(d.issuedOn), 25)}${text(80, 350, "To whom it may concern", 27, `font-weight="700"`)}${text(80, 420, "Confirmation of employment", 32, `font-weight="700"`)}
${lines(80, 490, wrap(body, 66), 26, 42)}${text(80, 720, "Yours faithfully,", 26)}<path d="M85 800c30-55 45-45 40-5s25 25 45-15 25 40 60-5 40 25 85-8" fill="none" stroke="#23406f" stroke-width="4" stroke-linecap="round"/>${text(80, 860, "Head of Human Resources", 24)}${text(80, 895, d.employerName, 24)}${notes(d)}`);
}

function businessCertificate(_: OnboardingCase, d: CaseDocument): string {
  return page(1000, 1414, `<rect x="40" y="40" width="920" height="1334" fill="none" stroke="#8a6d1f" stroke-width="6"/><rect x="56" y="56" width="888" height="1302" fill="none" stroke="#c9b458" stroke-width="2"/>
<g text-anchor="middle">${text(500, 230, "Register of Businesses", 30, `fill="#5d6675"`)}${text(500, 310, "Certificate of Registration", 48, `font-weight="700"`)}${text(500, 470, "This certifies that the business", 26)}${text(500, 550, d.employerName, 46, `font-weight="700"`)}${text(500, 630, "is registered in the name of", 26)}${text(500, 705, d.holderName, 38, `font-weight="700"`)}${text(500, 850, `Registered on ${date(d.issuedOn)}`, 26)}${text(500, 895, "Registration number SYN-771204", 24)}</g>
<circle cx="500" cy="1080" r="80" fill="#c9b458" opacity=".55"/><circle cx="500" cy="1080" r="62" fill="none" stroke="#8a6d1f" stroke-width="3"/>${notes(d)}`);
}

const DRAW: Record<CaseDocument["type"], (c: OnboardingCase, d: CaseDocument) => string> = {
  identity_proof: identityCard, address_proof: utilityBill, employment_proof: employmentLetter, business_proof: businessCertificate, other: employmentLetter,
};

let count = 0;
for (const c of loadSampleCases()) {
  mkdirSync(`${ORIGINALS_DIR}/${c.id}`, { recursive: true });
  for (const d of c.documents) {
    writeFileSync(`${ORIGINALS_DIR}/${c.id}/${d.id}.svg`, DRAW[d.type](c, d));
    count += 1;
  }
}
console.log(`Drew ${count} documents.`);
