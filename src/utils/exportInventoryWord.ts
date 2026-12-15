import {
  AlignmentType, Document, HeightRule, Packer, PageOrientation, Paragraph, Table, TableCell,
  TableLayoutType, TableRow, TextRun, VerticalAlign, WidthType,
} from 'docx';
import { inventoryCodeColumns, inventoryDocument, inventoryPage } from './printInventory';

type Content = ReturnType<typeof inventoryDocument>;
const twips = (mm: number) => Math.round(mm / 25.4 * 1440);
const font = { ascii: 'Arial', hAnsi: 'Arial', eastAsia: 'Microsoft YaHei' };

function paragraph(text: string, size = 16, bold = false, centered = false, mono = false) {
  const lines = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').split(/\r\n?|\n/);
  return new Paragraph({
    alignment: centered ? AlignmentType.CENTER : AlignmentType.LEFT,
    spacing: { before: 0, after: 0 },
    children: lines.map((line, index) => new TextRun({
      text: line, size, bold, font: mono ? { ...font, ascii: 'Consolas', hAnsi: 'Consolas' } : font,
      ...(index > 0 ? { break: 1 } : {}),
    })),
  });
}

export async function exportInventoryWord(content: Content): Promise<Blob> {
  const width = twips(inventoryPage.width - 2 * inventoryPage.margin);
  const columnWidths = content.columns.map(({ fraction }) => Math.round(fraction * width));
  columnWidths[columnWidths.length - 1] += width - columnWidths.reduce((sum, value) => sum + value, 0);
  const row = (values: string[], header = false) => new TableRow({
    tableHeader: header,
    cantSplit: true,
    height: { value: twips(4.2), rule: HeightRule.ATLEAST },
    children: values.map((text, index) => {
      const { key } = content.columns[index];
      return new TableCell({
        width: { size: columnWidths[index], type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        children: [paragraph(text, 16, header, !header && key === 'number', !header && inventoryCodeColumns.includes(key))],
      });
    }),
  });
  const margin = twips(inventoryPage.margin);
  const doc = new Document({
    title: content.title,
    sections: [{
      properties: {
        page: {
          size: { width: twips(inventoryPage.height), height: twips(inventoryPage.width), orientation: PageOrientation.LANDSCAPE },
          margin: { top: margin, bottom: margin, left: margin, right: margin },
        },
      },
      children: [
        paragraph(content.title, 26, true), paragraph(content.scope), paragraph(content.summary),
        new Table({
          width: { size: width, type: WidthType.DXA }, columnWidths, layout: TableLayoutType.FIXED,
          margins: { top: twips(.45), bottom: twips(.45), left: twips(1), right: twips(1) },
          rows: [row(content.columns.map(({ label }) => label), true), ...content.rows.map((values) => row(values))],
        }),
        paragraph(content.signature),
      ],
    }],
  });
  return Packer.toBlob(doc);
}
