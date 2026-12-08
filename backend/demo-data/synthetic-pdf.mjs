// Builds a minimal one-page text PDF (Helvetica, Latin-1 text) for synthetic test documents.
export function syntheticPdf(lines) {
  let y = 750;
  const content = lines.map((line) => {
    const text = line.replace(/[\\()]/g, (c) => '\\' + c);
    const op = `BT /F1 10 Tf 50 ${y} Td (${text}) Tj ET`;
    y -= 18;
    return op;
  }).join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (const object of objects) { offsets.push(Buffer.byteLength(pdf, 'latin1')); pdf += object; }
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/**
 * The RM180 sample with the invoice in Bahasa Malaysia: same quantities and prices as
 * PO-1001 / DO-1001 / INV-1001, but the invoice names the products differently.
 * Without pairing, no invoice line matches; after the pairings are confirmed the result
 * is the RM180 sample again.
 */
export function malayInvoiceSample(invoiceNumber = 'INV-2001') {
  const header = (title, number, ref) => ['ABC SUPPLIES SDN BHD', title, `${number}${ref ? '   Ref: PO-2001' : ''}   Date: 0${ref ? 3 : 1}/12/2026`];
  return {
    po: syntheticPdf([...header('PURCHASE ORDER', 'PO No: PO-2001', false),
      '1 Cooking Oil 5L 20 CTN RM40.00 RM800.00', '2 Rice 10kg 10 BAG RM25.00 RM250.00', '3 Sugar 1kg 5 PKT RM2.00 RM10.00']),
    do: syntheticPdf([...header('DELIVERY ORDER', 'DO No: DO-2001', true),
      '1 Cooking Oil 5L 18 CTN', '2 Rice 10kg 10 BAG', '3 Sugar 1kg 5 PKT']),
    invoice: syntheticPdf([...header('SUPPLIER INVOICE', `Invoice No: ${invoiceNumber}`, true),
      '1 Minyak Masak 5L 20 CTN RM45.00 RM900.00', '2 Beras 10kg 10 BAG RM25.00 RM250.00', '3 Gula Pasir 1kg 5 PKT RM2.00 RM10.00']),
  };
}

/**
 * A delivery split over two trips, with goods sent back and a credit note:
 * PO 20 CTN oil at RM40; DO 12 CTN and a second DO 8 CTN; 2 CTN returned; invoice for 20 CTN;
 * credit note for the 2 returned cartons (RM80). The credit settles the difference, so it can be
 * approved without an explanation.
 */
export function splitDeliverySample(invoiceNumber = 'INV-3001') {
  const header = (title, number, date, ref = 'Ref: PO-3001') => ['ABC SUPPLIES SDN BHD', title, `${number}   ${ref}   Date: ${date}`];
  return {
    po: syntheticPdf([...header('PURCHASE ORDER', 'PO No: PO-3001', '01/12/2026', ''),
      '1 Cooking Oil 5L 20 CTN RM40.00 RM800.00', '2 Rice 10kg 10 BAG RM25.00 RM250.00']),
    do: syntheticPdf([...header('DELIVERY ORDER', 'DO No: DO-3001', '02/12/2026'), '1 Cooking Oil 5L 12 CTN', '2 Rice 10kg 10 BAG']),
    do2: syntheticPdf([...header('DELIVERY ORDER', 'DO No: DO-3002', '04/12/2026'), '1 Cooking Oil 5L 8 CTN']),
    return: syntheticPdf([...header('RETURN NOTE', 'Return Note No: RN-3001', '05/12/2026'), 'Damaged on arrival', '1 Cooking Oil 5L 2 CTN']),
    invoice: syntheticPdf([...header('SUPPLIER INVOICE', `Invoice No: ${invoiceNumber}`, '05/12/2026'),
      '1 Cooking Oil 5L 20 CTN RM40.00 RM800.00', '2 Rice 10kg 10 BAG RM25.00 RM250.00', 'Total RM1,050.00']),
    credit: syntheticPdf([...header('CREDIT NOTE', 'Credit Note No: CN-3001', '06/12/2026', `For: ${invoiceNumber}`),
      '1 Cooking Oil 5L 2 CTN RM40.00 RM80.00']),
  };
}

/**
 * One purchase for the demo's history: PO, DO and invoice dated in a given month.
 * date: { y, m } (month 1-12); oil: { po, invoice } unit prices; delivered / invoiced cartons of oil.
 * Rice and sugar always match. Returns { po, do, invoice } PDFs.
 */
export function monthlySample({ y, m, branchCode, oil, delivered = 20, invoiced = 20 }) {
  const mm = String(m).padStart(2, '0');
  const yy = String(y);
  const no = `${yy.slice(2)}${mm}${branchCode}`;
  const header = (title, number, day, ref = true) => ['ABC SUPPLIES SDN BHD', title, `${number}${ref ? `   Ref: PO-${no}` : ''}   Date: ${day}/${mm}/${yy}`];
  const money = (n) => 'RM' + n.toFixed(2);
  const fixed = ['2 Rice 10kg 10 BAG RM25.00 RM250.00', '3 Sugar 1kg 5 PKT RM2.00 RM10.00'];
  return {
    po: syntheticPdf([...header('PURCHASE ORDER', `PO No: PO-${no}`, '05', false), `1 Cooking Oil 5L 20 CTN ${money(oil.po)} ${money(oil.po * 20)}`, ...fixed]),
    do: syntheticPdf([...header('DELIVERY ORDER', `DO No: DO-${no}`, '07'), `1 Cooking Oil 5L ${delivered} CTN`, '2 Rice 10kg 10 BAG', '3 Sugar 1kg 5 PKT']),
    invoice: syntheticPdf([...header('SUPPLIER INVOICE', `Invoice No: INV-${no}`, '09'), `1 Cooking Oil 5L ${invoiced} CTN ${money(oil.invoice)} ${money(oil.invoice * invoiced)}`, ...fixed]),
  };
}
