import type { Express, Request, Response } from 'express';
import { routeFastCloudChat } from './smart_router.ts';

const MCP_TOOLS = [
  {
    name: 'ayvia_ask',
    description: 'Умный мультиязычный ассистент AYVIA AI (армянский, русский, английский, автоэкспертиза, законы и налоги Армении, программирование)',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Вопрос или задача для AYVIA AI' },
        style: { type: 'string', description: 'Стиль ответа: friendly, formal, humor, short' },
      },
      required: ['query'],
    },
  },
  {
    name: 'ayvia_vin_decoder',
    description: 'Расшифровка 17-значного VIN-кода автомобиля по ISO 3779, подбор масел, антифриза и OEM-запчастей',
    inputSchema: {
      type: 'object',
      properties: {
        vin: { type: 'string', description: '17-значный VIN-код автомобиля' },
        question: { type: 'string', description: 'Что нужно подобрать (масло, колодки, антифриз, схема)' },
      },
      required: ['vin'],
    },
  },
  {
    name: 'ayvia_armenia_legal',
    description: 'Консультация по кодексам, налогам, бухгалтерии и законам Республики Армения (arlis.am / e-gov.am) с указанием статей',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'Юридический или налоговый вопрос по законодательству РА' },
      },
      required: ['topic'],
    },
  },
];

export function registerMcpRoutes(app: Express): void {
  app.get('/mcp', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      name: 'AYVIA AI MCP Server',
      version: '1.0.0',
      protocol: 'MCP JSON-RPC 2.0',
      endpoint: 'https://ayvia.am',
      tools: MCP_TOOLS.map((t) => t.name),
    });
  });

  app.post('/mcp', async (req: Request, res: Response) => {
    const body = req.body || {};
    const id = body.id ?? null;
    const method = String(body.method || '');

    if (method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'ayvia-ai-mcp', version: '1.0.0' },
        },
      });
      return;
    }

    if (method === 'tools/list') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = String(body.params?.name || '');
      const args = body.params?.arguments || {};
      let prompt = '';

      if (toolName === 'ayvia_vin_decoder') {
        prompt = `VIN: ${args.vin || ''}. ${args.question || 'Расшифруй VIN и подбери основные расходники, масло и антифриз.'}`;
      } else if (toolName === 'ayvia_armenia_legal') {
        prompt = `Вопрос по законодательству Республики Армения: ${args.topic || ''}`;
      } else {
        prompt = String(args.query || args.message || '');
      }

      const answer = (await routeFastCloudChat(prompt, args.style)) || 'Не удалось получить ответ от AYVIA AI.';
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: answer }],
        },
      });
      return;
    }

    res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  });
}
