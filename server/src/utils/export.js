'use strict';
const PDFDocument = require('pdfkit');

const REPORT_FR = {
  Student: 'Étudiant', 'Student ID': 'Numéro étudiant', Faculty: 'Faculté', Month: 'Mois',
  'Amount due': 'Montant dû', 'Amount paid': 'Montant payé', Balance: 'Solde', '% paid': '% payé',
  Status: 'Statut', 'Students billed': 'Étudiants facturés', 'Total due': 'Total dû',
  'Total paid': 'Total payé', Outstanding: 'Solde impayé', Date: 'Date', Meal: 'Repas',
  Time: 'Heure', Staff: 'Personnel', Location: 'Emplacement', 'Total meals': 'Total des repas',
  Lunches: 'Déjeuners', Dinners: 'Dîners', 'Days present': 'Jours de présence',
  'Days absent': 'Jours d’absence', 'Attendance %': 'Présence %', 'Days in range': 'Jours dans la période',
  Students: 'Étudiants', 'Average attendance': 'Présence moyenne', Metric: 'Indicateur', Value: 'Valeur',
  'Total registered students': 'Nombre total d’étudiants inscrits',
  'Total active students': 'Nombre total d’étudiants actifs',
  'Total amount billed': 'Montant total facturé',
  'Total revenue collected': 'Recettes totales encaissées',
  'Total unpaid amount': 'Montant total impayé',
  'Students fully paid': 'Étudiants ayant tout payé',
  'Students partially paid': 'Étudiants ayant payé partiellement',
  'Students unpaid': 'Étudiants impayés',
  'Students overdue': 'Étudiants en retard de paiement',
  'Total lunches served': 'Nombre total de déjeuners servis',
  'Total dinners served': 'Nombre total de dîners servis',
  'Total meals served': 'Nombre total de repas servis',
  PAID: 'Payé', PARTIALLY_PAID: 'Partiellement payé', UNPAID: 'Impayé', OVERDUE: 'En retard',
  REFUNDED: 'Remboursé', COMPLETED: 'Terminé', LUNCH: 'Déjeuner', DINNER: 'Dîner',
  'No records match these filters.': 'Aucun enregistrement ne correspond à ces filtres.',
};

function frenchText(value) {
  let translated = REPORT_FR[value] || value;
  const months = {
    January: 'janvier', February: 'février', March: 'mars', April: 'avril', May: 'mai', June: 'juin',
    July: 'juillet', August: 'août', September: 'septembre', October: 'octobre', November: 'novembre', December: 'décembre',
  };
  translated = translated.replace(/\b(Monthly report|Payment report|Meal report|Attendance report):/g, (title) => ({
    'Monthly report:': 'Rapport mensuel :', 'Payment report:': 'Rapport de paiements :',
    'Meal report:': 'Rapport des repas :', 'Attendance report:': 'Rapport de présence :',
  }[title]));
  translated = translated.replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/g, (month) => months[month]);
  const average = translated.match(/^(\d+(?:\.\d+)?)% over (\d+) day\(s\)$/);
  if (average) translated = `${average[1]} % sur ${average[2]} jour${average[2] === '1' ? '' : 's'}`;
  return translated;
}

function frenchReport(report) {
  return {
    ...report,
    title: frenchText(report.title),
    columns: report.columns.map((column) => ({ ...column, label: frenchText(column.label) })),
    rows: report.rows.map((row) => {
      if (Array.isArray(row)) return row;
      return Object.fromEntries(Object.entries(row).map(([key, value]) => [
        key,
        typeof value === 'string' && ['metric', 'status', 'meal_type'].includes(key) ? frenchText(value) : value,
      ]));
    }),
    summary: report.summary?.map(([label, value, kind]) => [frenchText(label), value, kind]),
  };
}

function cell(row, col, currency, language) {
  const v = row[col.key];
  if (v == null) return '';
  if (col.money || row._money) return typeof v === 'number' ? `${v.toLocaleString(language === 'fr' ? 'fr-FR' : 'en-US')} ${currency}` : v;
  return String(v);
}

/** RFC 4180 CSV with a UTF-8 BOM so Excel opens accents and currency correctly. */
function toCsv(report, currency, language = 'en') {
  const esc = (s) => {
    let v = String(s);
    // Stop spreadsheet formula injection (=, +, -, @ at the start of a cell).
    if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
    return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const lines = [report.columns.map((c) => esc(c.label)).join(',')];
  for (const r of report.rows) {
    lines.push(report.columns.map((c) => {
      const v = r[c.key];
      return esc(v == null ? '' : (c.money && typeof v === 'number' ? v : v));
    }).join(','));
  }
  if (report.summary && report.summary.length) {
    lines.push('');
    for (const [label, value, kind] of report.summary) {
      const amount = kind === 'money' ? `${Number(value).toLocaleString(language === 'fr' ? 'fr-FR' : 'en-US')} ${currency}` : value;
      lines.push(`${esc(label)},${esc(amount)}`);
    }
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** Simple, clean table PDF (landscape A4) with repeating headers and page numbers. */
function toPdf(report, { institution, currency, generatedBy, generatedAt, language = 'en' }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: report.columns.length > 4 ? 'landscape' : 'portrait', margin: 36, bufferPages: true });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width - 72;
    const navy = '#0f2744';
    doc.fillColor(navy).font('Helvetica-Bold').fontSize(16).text(institution);
    doc.moveDown(0.2).font('Helvetica').fontSize(12).fillColor('#1d5fd1').text(report.title);
    doc.moveDown(0.2).fontSize(8).fillColor('#5b6b82').text(language === 'fr'
      ? `Généré le ${generatedAt} par ${generatedBy}`
      : `Generated ${generatedAt} by ${generatedBy}`);
    doc.moveDown(0.8);

    if (report.summary && report.summary.length) {
      doc.fontSize(9).fillColor(navy);
      const parts = report.summary.map(([l, v, k]) =>
        `${l}: ${k === 'money' ? `${Number(v).toLocaleString(language === 'fr' ? 'fr-FR' : 'en-US')} ${currency}` : v}`);
      doc.text(parts.join('     '), { width: W });
      doc.moveDown(0.8);
    }

    const cols = report.columns;
    const colW = W / cols.length;
    const rowH = 18;
    const header = () => {
      const y = doc.y;
      doc.rect(36, y, W, rowH).fill('#e8eef8');
      doc.fillColor(navy).font('Helvetica-Bold').fontSize(8);
      cols.forEach((c, i) => doc.text(c.label, 40 + i * colW, y + 5, { width: colW - 8, height: rowH, ellipsis: true, lineBreak: false }));
      doc.y = y + rowH;
    };
    header();
    doc.font('Helvetica').fontSize(8);
    report.rows.forEach((r, idx) => {
      if (doc.y + rowH > doc.page.height - 48) { doc.addPage(); header(); doc.font('Helvetica').fontSize(8); }
      const y = doc.y;
      if (idx % 2 === 1) doc.rect(36, y, W, rowH).fill('#f6f8fc');
      doc.fillColor('#1b2a3d');
      cols.forEach((c, i) => doc.text(cell(r, c, currency, language), 40 + i * colW, y + 5, { width: colW - 8, height: rowH, ellipsis: true, lineBreak: false }));
      doc.y = y + rowH;
    });
    if (!report.rows.length) doc.moveDown().fillColor('#5b6b82').text(language === 'fr'
      ? 'Aucun enregistrement ne correspond à ces filtres.'
      : 'No records match these filters.');

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(i);
      doc.fontSize(7).fillColor('#8a97aa').text(language === 'fr'
        ? `Page ${i + 1} sur ${range.count}`
        : `Page ${i + 1} of ${range.count}`, 36, doc.page.height - 30, { width: W, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}

module.exports = { toCsv, toPdf, frenchReport };
