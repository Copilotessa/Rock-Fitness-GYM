import ExcelJS from 'exceljs';

const FORMATS = { money: '#,##0.00', int: '0', date: 'yyyy-mm-dd' };

export async function toWorkbookBuffer(report) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(report.title.slice(0, 31));
  ws.columns = report.columns.map((c) => ({
    header: c.label,
    key: c.key,
    width: c.type === 'text' ? 28 : 16,
    style: FORMATS[c.type] ? { numFmt: FORMATS[c.type] } : {},
  }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  for (const row of report.rows) {
    ws.addRow(
      report.columns.reduce((o, c) => {
        const v = row[c.key];
        o[c.key] = c.type === 'date' && v ? new Date(`${v}T00:00:00Z`) : v ?? null;
        return o;
      }, {}),
    );
  }
  if (report.totals) {
    const t = ws.addRow(report.columns.reduce((o, c) => ({ ...o, [c.key]: report.totals[c.key] ?? '' }), {}));
    t.font = { bold: true };
  }
  return wb.xlsx.writeBuffer();
}
