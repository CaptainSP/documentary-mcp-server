import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';

@Injectable()
export class McpApiKeyMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const path = req.path ?? req.url ?? '';
    if (!path.includes('/mcp')) return next();

    const expectedKey = process.env.MCP_API_KEY;
    if (!expectedKey || expectedKey === '') return next();

    const apiKey = req.headers['api_key'] ?? req.headers['x-api-key'];
    const authHeader = req.headers.authorization;
    const bearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const key = apiKey ?? bearer;
    if (key !== expectedKey) {
      res.status(401).json({ error: 'Unauthorized', message: 'Invalid or missing API_KEY' });
      return;
    }
    next();
  }
}
