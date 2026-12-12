import fs from 'fs';
import path from 'path';
import ExcelJS from 'exceljs';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';
import PptxGenJS from 'pptxgenjs';
import PDFDocument from 'pdfkit';
import { chat, type ChatMessage } from './ai.ts';

const FILES_DIR = path.resolve(process.cwd(), 'data', 'generated');

function ensureFilesDir() {
  fs.mkdirSync(FILES_DIR, { recursive: true });
}

// 1. Создание Excel (.xlsx) таблицы с формулами
async function createExcelReport(userText: string): Promise<{ url: string; filename: string; summary: string }> {
  ensureFilesDir();
  const prompt =
    'Пользователь просит создать Excel-таблицу. Верни СТРОГО валидный JSON без markdown-обёрток формата:\n' +
    '{"sheetName":"Лист1","headers":["Колонка 1","Колонка 2","Сумма"],"rows":[["Позиция 1",100,200]],"summary":"Краткое пояснение расчётов"}\n' +
    'Запрос: ' + userText;

  const raw = await chat([{ role: 'user', content: prompt }], {
    systemInstruction: 'Return ONLY valid JSON for Excel table generation.',
    fast: true,
  });

  let parsed = { sheetName: 'Отчёт', headers: ['Показатель', 'Значение'], rows: [['Итого', 0]] as unknown[][], summary: 'Таблица сформирована.' };
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) parsed = { ...parsed, ...JSON.parse(m[0]) };
  } catch {}

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet((parsed.sheetName || 'Отчёт').slice(0, 30));
  ws.addRow(parsed.headers);
  ws.getRow(1).font = { bold: true };
  for (const r of parsed.rows) ws.addRow(r);

  const filename = `ayvia_table_${Date.now()}.xlsx`;
  await wb.xlsx.writeFile(path.join(FILES_DIR, filename));
  return { url: `/generated/${filename}`, filename, summary: parsed.summary };
}

// 2. Создание Word (.docx) документа (договор, КП, письмо, инструкция)
async function createWordDoc(userText: string): Promise<{ url: string; filename: string; preview: string }> {
  ensureFilesDir();
  const content = await chat([{ role: 'user', content: userText }], {
    systemInstruction:
      'Ты — юрист и бизнес-ассистент. Составь полный, грамотный официальный документ (договор, коммерческое предложение, письмо или инструкцию) на языке пользователя. Без лишних вступлений — сразу текст документа.',
  });

  const lines = content.split(/\r?\n/);
  const children: Paragraph[] = [];
  for (const line of lines) {
    const clean = line.replace(/^#+\s*/, '').trim();
    if (!clean) {
      children.push(new Paragraph({ text: '' }));
    } else if (line.startsWith('#')) {
      children.push(new Paragraph({ text: clean, heading: HeadingLevel.HEADING_2 }));
    } else {
      children.push(new Paragraph({ children: [new TextRun({ text: clean, size: 24 })] }));
    }
  }

  const doc = new Document({ sections: [{ children }] });
  const buf = await Packer.toBuffer(doc);
  const filename = `ayvia_doc_${Date.now()}.docx`;
  fs.writeFileSync(path.join(FILES_DIR, filename), buf);
  return { url: `/generated/${filename}`, filename, preview: content.slice(0, 450) };
}

// 3. Создание PowerPoint (.pptx) презентации
async function createPptxDeck(userText: string): Promise<{ url: string; filename: string; count: number }> {
  ensureFilesDir();
  const prompt =
    'Составь структуру презентации (5-7 слайдов). Верни СТРОГО JSON без markdown:\n' +
    '{"title":"Заголовок","slides":[{"title":"Слайд 1","bullets":["Пункт 1","Пункт 2"]}]}\n' +
    'Тема: ' + userText;

  const raw = await chat([{ role: 'user', content: prompt }], {
    systemInstruction: 'Return ONLY valid JSON for PowerPoint presentation.',
    fast: true,
  });

  let deck = { title: 'Презентация Ayvia AI', slides: [{ title: 'Обзор', bullets: [userText] }] };
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) deck = { ...deck, ...JSON.parse(m[0]) };
  } catch {}

  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';

  const titleSlide = pptx.addSlide();
  titleSlide.background = { color: '111827' };
  titleSlide.addText(deck.title, { x: 0.8, y: 2.2, w: 11.5, h: 1.5, fontSize: 36, bold: true, color: 'F59E0B' });

  for (const sl of deck.slides) {
    const s = pptx.addSlide();
    s.background = { color: '18181B' };
    s.addText(sl.title, { x: 0.7, y: 0.5, w: 11.8, h: 0.9, fontSize: 26, bold: true, color: 'FBBF24' });
    const bulletText = (sl.bullets || []).map((b) => `• ${b}`).join('\n');
    s.addText(bulletText, { x: 0.8, y: 1.6, w: 11.5, h: 4.8, fontSize: 18, color: 'F4F4F5', valign: 'top' });
  }

  const filename = `ayvia_presentation_${Date.now()}.pptx`;
  await pptx.writeFile({ fileName: path.join(FILES_DIR, filename) });
  return { url: `/generated/${filename}`, filename, count: deck.slides.length };
}

// 4. Создание PDF (.pdf) отчёта
async function createPdfReport(userText: string): Promise<{ url: string; filename: string; preview: string }> {
  ensureFilesDir();
  const reportText = await chat([{ role: 'user', content: userText }], {
    systemInstruction: 'Ты — бизнес-аналитик. Подготовь структурированный аналитический отчёт с выводами и цифрами.',
  });

  const filename = `ayvia_report_${Date.now()}.pdf`;
  const outPath = path.join(FILES_DIR, filename);

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 45 });
    const stream = fs.createWriteStream(outPath);
    doc.pipe(stream);
    const fontPath = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
    if (fs.existsSync(fontPath)) doc.font(fontPath);
    doc.fontSize(16).text('AYVIA AI — Аналитический отчёт', { underline: true });
    doc.moveDown();
    doc.fontSize(11).text(reportText);
    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });

  return { url: `/generated/${filename}`, filename, preview: reportText.slice(0, 450) };
}

// 5. Создание векторного логотипа (SVG)
async function createVectorLogo(userText: string): Promise<{ url: string; filename: string }> {
  ensureFilesDir();
  const svgRaw = await chat(
    [
      {
        role: 'user',
        content:
          'Создай минималистичный, современный векторный логотип в формате SVG (viewBox="0 0 512 512", чистая геометрия, контрастные цвета, аккуратная типографика). ' +
          'Верни ТОЛЬКО код от <svg ...> до </svg> без пояснений.\nЗапрос: ' +
          userText,
      },
    ],
    { systemInstruction: 'Return ONLY valid standalone SVG XML code.' }
  );

  const m = svgRaw.match(/<svg[\s\S]*?<\/svg>/i);
  const svgCode =
    m?.[0] ||
    `<svg xmlns="http://w3.org" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="#111827"/><circle cx="256" cy="220" r="95" fill="none" stroke="#f59e0b" stroke-width="24"/><text x="256" y="405" font-family="sans-serif" font-size="48" font-weight="bold" fill="#ffffff" text-anchor="middle">AYVIA</text></svg>`;

  const filename = `ayvia_logo_${Date.now()}.svg`;
  fs.writeFileSync(path.join(FILES_DIR, filename), svgCode, 'utf-8');
  return { url: `/generated/${filename}`, filename };
}

export async function runOfficeAndLogoSuite(messages: ChatMessage[], userText: string): Promise<string> {
  const low = (userText || '').toLowerCase();

  if (/(логотип|logo|эмблем)/i.test(low)) {
    const logo = await createVectorLogo(userText);
    return `🎨 **Векторный логотип готов!**\n\nФайл: **${logo.filename}**\n\n👉 [⬇ Скачать логотип (SVG)](${logo.url})`;
  }

  if (/(excel|эксел|xlsx|таблиц.*расход|посчитай.*зарплат|смет[ауы]|расчёт прибыли|расчет прибыли)/i.test(low)) {
    const xl = await createExcelReport(userText);
    return `📊 **Excel-таблица сформирована!**\n\n${xl.summary}\n\n👉 [⬇ Скачать таблицу (${xl.filename})](${xl.url})`;
  }

  if (/(powerpoint|pptx|презентац|слайд)/i.test(low)) {
    const ppt = await createPptxDeck(userText);
    return `📽️ **Презентация PowerPoint готова (${ppt.count} слайдов)!**\n\n👉 [⬇ Скачать презентацию (${ppt.filename})](${ppt.url})`;
  }

  if (/(отчёт pdf|отчет pdf|сделай pdf|в формате pdf|\.pdf)/i.test(low)) {
    const pdf = await createPdfReport(userText);
    return `📄 **PDF-отчёт сформирован!**\n\n${pdf.preview}...\n\n👉 [⬇ Скачать отчёт (${pdf.filename})](${pdf.url})`;
  }

  if (/(договор|коммерческ.*предложен|кп\b|word|docx|официальн.*письм|инструкц)/i.test(low)) {
    const doc = await createWordDoc(userText);
    return `📝 **Документ Word (.docx) подготовлен!**\n\n${doc.preview}...\n\n👉 [⬇ Скачать документ (${doc.filename})](${doc.url})`;
  }

  return await chat(messages);
}
