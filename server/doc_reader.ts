import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { createRequire } from 'module';
import { chat } from './ai.ts';

const require = createRequire(import.meta.url);
const pdfParse = require('pdf-parse') as (buf: Buffer) => Promise<{ text: string }>;

export async function extractDocumentText(filename: string, buffer: Buffer): Promise<string> {
  const low = (filename || '').toLowerCase();

  if (low.endsWith('.pdf')) {
    const parsed = await pdfParse(buffer);
    return (parsed.text || '').trim();
  }

  if (low.endsWith('.docx')) {
    const res = await mammoth.extractRawText({ buffer });
    return (res.value || '').trim();
  }

  if (low.endsWith('.xlsx') || low.endsWith('.xls')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const out: string[] = [];
    wb.eachSheet((ws) => {
      out.push(`--- Лист: ${ws.name} ---`);
      ws.eachRow((row, rowNumber) => {
        if (rowNumber <= 200) {
          const vals = Array.isArray(row.values) ? row.values.slice(1) : [];
          out.push(vals.map((v) => String(v ?? '')).join(' | '));
        }
      });
    });
    return out.join('\n').trim();
  }

  return buffer.toString('utf-8').trim();
}

export async function analyzeUploadedDocument(filename: string, buffer: Buffer, question: string): Promise<string> {
  const rawText = await extractDocumentText(filename, buffer);
  if (!rawText) {
    return `Не удалось извлечь текст из файла **${filename}** (возможно, это скан в виде картинки).`;
  }
  const clipped = rawText.slice(0, 14000);
  const prompt =
    `Файл: ${filename}\n` +
    `Вопрос/задача пользователя: ${question || 'Проанализируй этот документ, выдели главное, цифры и возможные риски/ошибки.'}\n\n` +
    `Содержимое документа:\n${clipped}`;

  return await chat([{ role: 'user', content: prompt }], {
    systemInstruction:
      'Ты — старший аналитик документов, юрист и аудитор. Внимательно изучи текст файла (договор, смету, таблицу или отчёт), найди точные ответы, цифры, несоответствия и дай чёткое резюме на языке пользователя.',
  });
}
