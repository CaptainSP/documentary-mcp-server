import { Module, NestModule, MiddlewareConsumer } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { McpModule } from '@rekog/mcp-nest';
import { randomUUID } from 'crypto';
import { Document } from './documents/entities/document.entity';
import { DocumentsModule } from './documents/documents.module';
import { McpDocumentsService } from './mcp/mcp-documents.service';
import { McpApiKeyMiddleware } from './mcp-api-key.middleware';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      useFactory: () => ({
        type: 'postgres',
        host: process.env.DB_HOST ?? 'localhost',
        port: parseInt(process.env.DB_PORT ?? '5432', 10),
        username: process.env.DB_USER ?? 'postgres',
        password: process.env.DB_PASSWORD ?? 'postgres',
        database: process.env.DB_NAME ?? 'documentary_mcp',
        entities: [Document],
        synchronize: true,
        logging: process.env.DB_LOGGING === 'true',
      }),
    }),
    McpModule.forRoot({
      name: 'documentary-mcp-server',
      version: '1.0.0',
      streamableHttp: {
        enableJsonResponse: false,
        sessionIdGenerator: () => randomUUID(),
        statelessMode: false,
      },
    }),
    DocumentsModule,
  ],
  providers: [McpDocumentsService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(McpApiKeyMiddleware).forRoutes('*');
  }
}
