// Fills in the college's "Fundraising Event Request" (portal/assets/forms/fundraising-event-request.pdf).
// The form has no fillable fields, so each answer is written on its blank line. Positions are in points
// from the page's top-left corner: [answer, line start x, line end x, line's bottom y]. Signature lines stay empty.
const FORM = 'assets/forms/fundraising-event-request.pdf';
const LINES = [
  ['submittedBy', 101.3, 288.9, 97.5], ['ext', 322.6, 410.9, 97.5], ['today', 474.7, 563, 97.5],
  ['org', 250.1, 531.6, 124.4],
  ['eventName', 96, 372, 147],
  ['purpose', 228.4, 565, 169.4],
  ['items', 122.9, 564.4, 191.9],
  ['dates', 112, 288.7, 214.4], ['from', 331.3, 386.5, 214.4], ['to', 462.6, 517.7, 214.4],
  ['location', 119.4, 583.1, 250.3],
  ['attendance', 146.2, 337.8, 283.8], ['fee', 500.4, 583.1, 277.2],
  ['personInCharge', 157.1, 337.9, 310.7], ['department', 432.7, 580.8, 296.8],
  ['phone', 461.7, 582.3, 323.7],
  ['account', 367.6, 582.8, 356.9],
  ['foundation', 340.2, 583.1, 383.7],
];

const shortDate = (iso) => { const [y, m, d] = String(iso || '').split('-').map(Number); return y ? `${m}/${d}/${y}` : ''; };
const clock = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}` : ''; };

// What goes on each line, from what was typed into the workflow.
export function fundraiserAnswers(d, today = new Date()) {
  return {
    ...d,
    today: `${today.getMonth() + 1}/${today.getDate()}/${today.getFullYear()}`,
    dates: d.endDate && d.endDate !== d.date ? `${shortDate(d.date)} to ${shortDate(d.endDate)}` : shortDate(d.date),
    from: clock(d.from), to: clock(d.to),
  };
}

// The club's own file name for these: EngRenaissance_Fundraising_Request_Form_[EventName].pdf
export const fundraiserFileName = (d) => `EngRenaissance_Fundraising_Request_Form_[${String(d.eventName || 'Event').replace(/[^A-Za-z0-9]+/g, '')}].pdf`;

// Returns the filled form as a Blob. The PDF library is only fetched when this runs.
export async function fillFundraiserRequest(data) {
  const [{ PDFDocument, StandardFonts, rgb }, res] = await Promise.all([import('../../vendor/pdf.js'), fetch(FORM)]);
  if (!res.ok) throw new Error('The blank form couldn’t be loaded. Check your connection and try again.');
  const pdf = await PDFDocument.load(await res.arrayBuffer());
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.getPage(0);
  const top = page.getHeight();
  const a = fundraiserAnswers(data);
  for (const [key, x0, x1, y] of LINES) {
    // The built-in font only has Western European letters; anything else is dropped rather than breaking the file.
    const text = String(a[key] ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '').trim();
    if (!text) continue;
    // Shrink long answers until they fit their line, down to a size that still reads.
    let size = 10.5;
    while (size > 6 && font.widthOfTextAtSize(text, size) > x1 - x0 - 4) size -= 0.5;
    page.drawText(text, { x: x0 + 3, y: top - (y - 3.5), size, font, color: rgb(0.05, 0.07, 0.2) });
  }
  pdf.setTitle(`Fundraising Event Request: ${a.eventName || ''}`);
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}
