import { jsPDF } from 'jspdf';
import { inventoryCodeColumns, inventoryDocument, inventoryPage } from './printInventory';

type Content = ReturnType<typeof inventoryDocument>;
const fontFamily = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';
const normalFont = `8px ${fontFamily}`;
const lineHeight = 10;
const cellPadding = 3;
const minRowHeight = 12;

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number) {
  return text.split(/\r\n?|\n/).flatMap((paragraph) => {
    const lines: string[] = [];
    let line = '';
    for (const char of paragraph) {
      if (line && ctx.measureText(line + char).width > width) {
        lines.push(line);
        line = '';
      }
      line += char;
    }
    lines.push(line);
    return lines;
  });
}

export async function exportInventoryPdf(content: Content): Promise<Blob> {
  await document.fonts.ready;
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4', compress: true });
  pdf.setProperties({ title: content.title });
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  const margin = inventoryPage.margin / 25.4 * 72;
  const bottom = height - margin;
  const tableWidth = width - margin * 2;
  const widths = content.columns.map(({ fraction }) => fraction * tableWidth);

  // 使用浏览器字体绘制，可直接保留中文、勾选符号及现场输入的字符。
  const scale = 3;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法绘制 PDF');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'middle';
  ctx.lineWidth = .45;
  ctx.strokeStyle = '#777';
  let y = margin;
  let page = 0;
  const reset = () => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#161616';
    y = margin;
  };
  const savePage = () => {
    if (page++ > 0) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, width, height, undefined, 'FAST');
  };
  const textBlock = (text: string, font: string, spacing = lineHeight) => {
    ctx.font = font;
    for (const line of wrap(ctx, text, tableWidth)) {
      if (y + spacing > bottom) { savePage(); reset(); }
      ctx.fillText(line, margin, y + spacing / 2);
      y += spacing;
    }
  };
  const fontFor = (column: number, header: boolean) => header ? `bold ${normalFont}` :
    inventoryCodeColumns.includes(content.columns[column].key) ? `8px monospace, ${fontFamily}` : normalFont;
  const wrapCells = (values: string[], header: boolean) => values.map((value, index) => {
    ctx.font = fontFor(index, header);
    return wrap(ctx, value, widths[index] - 2 * cellPadding);
  });
  const drawRow = (cells: string[][], rowHeight: number, header: boolean) => {
    let x = margin;
    cells.forEach((lines, index) => {
      const cellWidth = widths[index];
      ctx.strokeRect(x, y, cellWidth, rowHeight);
      ctx.font = fontFor(index, header);
      const center = !header && content.columns[index].key === 'number';
      ctx.textAlign = center ? 'center' : 'left';
      const top = y + (rowHeight - lines.length * lineHeight) / 2;
      lines.forEach((line, offset) => {
        ctx.fillText(line, x + (center ? cellWidth / 2 : cellPadding), top + (offset + .5) * lineHeight);
      });
      x += cellWidth;
    });
    ctx.textAlign = 'left';
    y += rowHeight;
  };
  const header = wrapCells(content.columns.map(({ label }) => label), true);
  const headerHeight = Math.max(...header.map((lines) => lines.length)) * lineHeight + 2;
  const newTablePage = () => {
    savePage();
    reset();
    drawRow(header, headerHeight, true);
  };

  reset();
  textBlock(content.title, `bold 13px ${fontFamily}`, 17);
  textBlock(content.scope, normalFont);
  textBlock(content.summary, normalFont);
  y += 4;
  if (y + headerHeight + minRowHeight > bottom) newTablePage();
  else drawRow(header, headerHeight, true);
  for (const values of content.rows) {
    const cells = wrapCells(values, false);
    const lines = Math.max(...cells.map((cell) => cell.length));
    const rowHeight = lines * lineHeight + 2;
    if (y + minRowHeight > bottom ||
        (y + rowHeight > bottom && margin + headerHeight + rowHeight <= bottom)) newTablePage();
    // 单条资产备注超过一页时，续页保留剩余内容。
    for (let start = 0; start < lines;) {
      const count = Math.min(lines - start, Math.floor((bottom - y - 2) / lineHeight));
      drawRow(cells.map((cell) => cell.slice(start, start + count)), count * lineHeight + 2, false);
      start += count;
      if (start < lines) newTablePage();
    }
  }
  y += 4;
  textBlock(content.signature, normalFont);
  savePage();
  return pdf.output('blob');
}
