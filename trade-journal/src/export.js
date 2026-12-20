import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { PEOPLE, formatPeriod, groupBy, summarize } from '../public/calc.js';

const nameOf = (id) => PEOPLE.find((p) => p.id === id).name;
const INK = '1F2F7A';
const GREEN = '1B7A4B';
const RED = 'B3372F';

/** One description of the report, drawn as either Excel or PDF. */
function buildReport(trades, people, month) {
  const perPerson = people.map((p) => ({ name: p.name, trades: trades.filter((t) => t.person === p.id) }));
  const ordered = [...trades].sort(
    (a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt),
  );

  const periodSection = (title, first, period) => ({
    title,
    columns: [
      { name: 'Person', width: 12 },
      { name: first, width: 14 },
      { name: 'Calls', width: 8, type: 'count', total: true },
      { name: 'Invested', width: 16, type: 'money', total: true },
      { name: 'New money added', width: 18, type: 'money', total: true },
      { name: 'Profit / loss', width: 16, type: 'profit', total: true },
      { name: 'Return %', width: 11, type: 'percent' },
    ],
    rows: perPerson.flatMap(({ name, trades: list }) =>
      groupBy(list, period)
        .reverse()
        .map((g) => [name, formatPeriod(g.key), g.calls, g.invested, g.capital, g.profit, g.returnPct]),
    ),
  });

  const totals = [
    ['Calls taken', 'count', 'calls'],
    ['Profit calls', 'count', 'wins'],
    ['Loss calls', 'count', 'losses'],
    ['Total invested in calls', 'money', 'invested'],
    ['Own money put in', 'money', 'capital'],
    ['Net profit / loss', 'profit', 'profit'],
  ];
  // Balance and return on own money only make sense over the full history.
  if (!month) {
    totals.push(['Own money + profit', 'money', 'balance'], ['Return on own money', 'percent', 'returnOnCapitalPct']);
  }
  const totalColumns = perPerson.map(({ name, trades: list }) => ({ name, summary: summarize(list) }));
  if (people.length > 1) totalColumns.push({ name: 'Both', summary: summarize(trades) });

  return {
    heading: `Trade journal: ${people.map((p) => p.name).join(' and ')}`,
    period: month ? formatPeriod(month) : 'All dates',
    sections: [
      {
        title: 'Total',
        columns: [{ name: 'Summary', width: 26 }, ...totalColumns.map((c) => ({ name: c.name, width: 18, type: 'count' }))],
        rows: totals.map(([label, type, field]) => [
          label,
          ...totalColumns.map((c) => ({ value: c.summary[field], type })),
        ]),
      },
      periodSection('Month wise', 'Month', 'month'),
      periodSection('Day wise', 'Date', 'day'),
      {
        title: 'All calls',
        columns: [
          { name: 'Date', width: 14 },
          { name: 'Person', width: 12 },
          { name: 'Invested', width: 16, type: 'money', total: true },
          { name: 'New money added', width: 18, type: 'money', total: true },
          { name: 'Profit / loss', width: 16, type: 'profit', total: true },
          { name: 'Note', width: 34 },
        ],
        rows: ordered.map((t) => [
          formatPeriod(t.date), nameOf(t.person), t.invested, t.newCapital, t.profit, t.note,
        ]),
      },
    ],
  };
}

// A cell is a plain value, or { value, type } when its type differs from its column's.
const cellOf = (cell, column) =>
  cell !== null && typeof cell === 'object' ? cell : { value: cell, type: column.type };

const columnTotal = (rows, i) => Math.round(rows.reduce((t, row) => t + row[i], 0) * 100) / 100;

const FORMATS = {
  count: '0',
  money: '"₹"#,##0.00',
  profit: '"₹"#,##0.00;[Red]-"₹"#,##0.00',
  percent: '0.00"%"',
};

export async function toExcel(trades, people, month) {
  const report = buildReport(trades, people, month);
  const book = new ExcelJS.Workbook();
  const FIRST = 4;
  for (const { title, columns, rows } of report.sections) {
    const sheet = book.addWorksheet(title, { views: [{ state: 'frozen', ySplit: FIRST - 1 }] });
    sheet.columns = columns.map((c) => ({ width: c.width }));
    sheet.getCell('A1').value = `${report.heading} (${report.period})`;
    sheet.getCell('A1').font = { bold: true, size: 13 };

    columns.forEach((c, i) => {
      const cell = sheet.getRow(FIRST - 1).getCell(i + 1);
      cell.value = c.name;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${INK}` } };
      cell.alignment = { horizontal: c.type ? 'right' : 'left' };
    });

    rows.forEach((row, r) => {
      row.forEach((raw, i) => {
        const { value, type } = cellOf(raw, columns[i]);
        const cell = sheet.getRow(FIRST + r).getCell(i + 1);
        cell.value = value;
        if (type) cell.numFmt = FORMATS[type];
      });
    });

    if (rows.length && columns.some((c) => c.total)) {
      const last = FIRST + rows.length - 1;
      const totalRow = sheet.getRow(last + 1);
      totalRow.getCell(1).value = 'Total';
      totalRow.getCell(1).font = { bold: true };
      columns.forEach((c, i) => {
        if (!c.total) return;
        const cell = totalRow.getCell(i + 1);
        const { letter } = sheet.getColumn(i + 1);
        cell.value = { formula: `SUM(${letter}${FIRST}:${letter}${last})`, result: columnTotal(rows, i) };
        cell.numFmt = FORMATS[c.type];
        cell.font = { bold: true };
        cell.border = { top: { style: 'thin' } };
      });
    }
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

const rupees = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function pdfText({ value, type }) {
  if (value === null || value === undefined) return '';
  if (type === 'money') return rupees.format(value);
  if (type === 'profit') return `${value > 0 ? '+' : ''}${rupees.format(value)}`;
  if (type === 'percent') return `${value.toFixed(2)}%`;
  // The built-in PDF fonts only cover Latin text.
  return String(value).replace(/₹/g, 'Rs.').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function toPdf(trades, people, month) {
  const report = buildReport(trades, people, month);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setFont('helvetica', 'bold').setFontSize(16).text(report.heading, 14, 16);
  doc.setFont('helvetica', 'normal').setFontSize(10);
  doc.text(`${report.period}. All amounts in rupees.`, 14, 22);

  let y = 32;
  for (const { title, columns, rows } of report.sections) {
    if (y > 170) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold').setFontSize(12).setTextColor(0).text(title, 14, y);
    const align = (type) => ({ halign: type ? 'right' : 'left' });
    const body = rows.map((row) =>
      row.map((raw, i) => {
        const cell = cellOf(raw, columns[i]);
        const styles = align(cell.type);
        if (cell.type === 'profit' && cell.value) styles.textColor = rgb(cell.value > 0 ? GREEN : RED);
        return { content: pdfText(cell), styles };
      }),
    );
    const foot = columns.map((c, i) => ({
      content: i === 0 ? 'Total' : c.total ? pdfText({ value: columnTotal(rows, i), type: c.type }) : '',
      styles: align(c.type),
    }));
    autoTable(doc, {
      startY: y + 3,
      margin: { left: 14, right: 14, bottom: 14 },
      head: [columns.map((c) => ({ content: c.name, styles: align(c.type) }))],
      body: rows.length ? body : [[{ content: 'No calls in this period.', colSpan: columns.length }]],
      foot: rows.length && columns.some((c) => c.total) ? [foot] : [],
      showFoot: 'lastPage',
      theme: 'grid',
      styles: { fontSize: 9, cellPadding: 1.8 },
      headStyles: { fillColor: rgb(INK) },
      footStyles: { fillColor: [235, 238, 248], textColor: 20 },
    });
    y = doc.lastAutoTable.finalY + 12;
  }
  return Buffer.from(doc.output('arraybuffer'));
}
