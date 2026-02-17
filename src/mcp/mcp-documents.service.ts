import { Injectable, Scope } from '@nestjs/common';
import { Tool, Resource, ResourceTemplate } from '@rekog/mcp-nest';
import { z } from 'zod';
import {
  DocumentsService,
  CreateDocumentDto,
  ListDocumentsDto,
  SearchDocumentsDto,
} from '../documents/documents.service';
import { TableOfContentsItem } from '../documents/entities/document.entity';

function tocToMarkdown(items: TableOfContentsItem[], indent = ''): string {
  return items
    .map((item) => {
      const bullet = `${indent}- ${item.title} (\`#${item.id}\`)`;
      const children = item.children?.length
        ? '\n' + tocToMarkdown(item.children, indent + '  ')
        : '';
      return bullet + children;
    })
    .join('\n');
}

@Injectable()
export class McpDocumentsService {
  constructor(private readonly documents: DocumentsService) {}

  // ─── TOOLS ──────────────────────────────────────────────

  @Tool({
    name: 'list_projects',
    description:
      'List all documentation projects. Call this first to get project names before listing or searching documents. Each project groups its own docs so agents can work per-project.',
    parameters: z.object({}),
  })
  async listProjects() {
    const projects = await this.documents.listProjects();
    if (projects.length === 0)
      return 'No projects yet. Use create_document with a projectName to create the first document in a project.';
    return JSON.stringify(
      projects.map((p) => ({ projectName: p.projectName, documentCount: p.documentCount })),
      null,
      2,
    );
  }

  @Tool({
    name: 'create_document',
    description:
      'Create or overwrite a document in a project. Use a clear project name (e.g. backend-api, frontend-app) so other agents can find docs. Content should be Markdown with headings (# ## ###) for automatic table of contents. Title is required; slug is optional (derived from title if omitted).',
    parameters: z.object({
      projectName: z.string().describe('Project name (e.g. backend-api)'),
      title: z.string().describe('Document title'),
      content: z.string().describe('Markdown content with headings for TOC'),
      slug: z.string().optional().describe('URL-friendly slug (auto-derived from title if omitted)'),
    }),
  })
  async createDocument({
    projectName,
    title,
    content,
    slug,
  }: {
    projectName: string;
    title: string;
    content: string;
    slug?: string;
  }) {
    const dto: CreateDocumentDto = { projectName, title, content, slug };
    const doc = await this.documents.create(dto);
    return JSON.stringify({
      id: doc.id,
      projectName: doc.projectName,
      title: doc.title,
      slug: doc.slug,
      tableOfContents: doc.tableOfContents,
      createdAt: doc.createdAt,
    });
  }

  @Tool({
    name: 'list_documents',
    description:
      'List documents in a project. Returns id, title, slug, tableOfContents, and dates. Use projectName from list_projects. Optional limit (default 50, max 100) and offset for pagination.',
    parameters: z.object({
      projectName: z.string().describe('Project name'),
      limit: z.number().optional().describe('Max results (default 50, max 100)'),
      offset: z.number().optional().describe('Pagination offset'),
    }),
  })
  async listDocuments({
    projectName,
    limit,
    offset,
  }: {
    projectName: string;
    limit?: number;
    offset?: number;
  }) {
    const dto: ListDocumentsDto = { projectName, limit, offset };
    const { documents, total } = await this.documents.list(dto);
    return JSON.stringify(
      {
        total,
        documents: documents.map((d) => ({
          id: d.id,
          projectName: d.projectName,
          title: d.title,
          slug: d.slug,
          tableOfContents: d.tableOfContents,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        })),
      },
      null,
      2,
    );
  }

  @Tool({
    name: 'search_documents',
    description:
      'Search documents in a project. By default uses full-text search (good for natural language). Set useRegex true for regex pattern in content. Returns matching doc id, title, slug, and a short snippet. Use get_document to read full content.',
    parameters: z.object({
      projectName: z.string().describe('Project name'),
      query: z.string().describe('Search query or regex pattern'),
      useRegex: z.boolean().optional().describe('Use regex instead of full-text (default false)'),
      limit: z.number().optional().describe('Max results'),
      offset: z.number().optional().describe('Pagination offset'),
    }),
  })
  async searchDocuments({
    projectName,
    query,
    useRegex,
    limit,
    offset,
  }: {
    projectName: string;
    query: string;
    useRegex?: boolean;
    limit?: number;
    offset?: number;
  }) {
    const dto: SearchDocumentsDto = {
      projectName,
      query,
      useRegex: useRegex ?? false,
      limit,
      offset,
    };
    const { results, total } = await this.documents.search(dto);
    return JSON.stringify(
      {
        total,
        results: results.map((r) => ({
          id: r.id,
          projectName: r.projectName,
          title: r.title,
          slug: r.slug,
          snippet: r.snippet,
          rank: r.rank,
        })),
      },
      null,
      2,
    );
  }

  @Tool({
    name: 'get_document',
    description:
      'Get one document by projectName + slug, or by id. Returns full content plus table of contents. For minimal token usage, pass sectionId to read only one section.',
    parameters: z.object({
      projectName: z.string().optional().describe('Project name (optional if id is set)'),
      slug: z.string().optional().describe('Document slug (optional if id is set)'),
      id: z.string().optional().describe('Document UUID'),
      sectionId: z.string().optional().describe('Section anchor id from TOC to read only that section'),
    }),
  })
  async getDocument({
    projectName,
    slug,
    id,
    sectionId,
  }: {
    projectName?: string;
    slug?: string;
    id?: string;
    sectionId?: string;
  }) {
    let doc = null;
    if (id) {
      doc = await this.documents.getById(id);
    } else if (projectName && slug) {
      doc = await this.documents.getBySlug(projectName, slug);
    }
    if (!doc) {
      return JSON.stringify({
        error: 'Document not found',
        hint: 'Provide either id or (projectName + slug).',
      });
    }

    if (sectionId) {
      const sectionContent = this.documents.getSectionContent(doc, sectionId);
      if (sectionContent) return sectionContent;
    }

    const tocMarkdown =
      doc.tableOfContents && doc.tableOfContents.length > 0
        ? '## Table of contents\n\n' + tocToMarkdown(doc.tableOfContents) + '\n\n---\n\n'
        : '';
    return tocMarkdown + doc.content;
  }

  @Tool({
    name: 'get_document_toc',
    description:
      'Get only the table of contents of a document (by projectName + slug or id). Use this to choose which section to read via get_document with sectionId for minimal token usage.',
    parameters: z.object({
      projectName: z.string().optional().describe('Project name (optional if id is set)'),
      slug: z.string().optional().describe('Document slug (optional if id is set)'),
      id: z.string().optional().describe('Document UUID'),
    }),
  })
  async getDocumentToc({
    projectName,
    slug,
    id,
  }: {
    projectName?: string;
    slug?: string;
    id?: string;
  }) {
    let doc = null;
    if (id) {
      doc = await this.documents.getById(id);
    } else if (projectName && slug) {
      doc = await this.documents.getBySlug(projectName, slug);
    }
    if (!doc) {
      return JSON.stringify({ error: 'Document not found' });
    }
    if (!doc.tableOfContents || doc.tableOfContents.length === 0) {
      return 'No table of contents (no markdown headings in document).';
    }
    return JSON.stringify(
      {
        title: doc.title,
        slug: doc.slug,
        projectName: doc.projectName,
        tableOfContents: doc.tableOfContents,
        asMarkdown: tocToMarkdown(doc.tableOfContents),
        hint: 'Use get_document with sectionId to read only one section.',
      },
      null,
      2,
    );
  }

  // ─── RESOURCE TEMPLATE ──────────────────────────────────

  @ResourceTemplate({
    name: 'document-content',
    description:
      'Read a document by project and slug. URI: mcp://documents/{projectName}/{slug}',
    uriTemplate: 'mcp://documents/{projectName}/{slug}',
    mimeType: 'text/markdown',
  })
  async getDocumentResource({ uri, projectName, slug }: { uri: string; projectName: string; slug: string }) {
    const doc = await this.documents.getBySlug(projectName, slug);
    if (!doc) {
      return {
        contents: [{ uri, mimeType: 'text/plain', text: `Document not found: ${projectName}/${slug}` }],
      };
    }
    const tocMarkdown =
      doc.tableOfContents && doc.tableOfContents.length > 0
        ? '## Table of contents\n\n' + tocToMarkdown(doc.tableOfContents) + '\n\n---\n\n'
        : '';
    return {
      contents: [{ uri, mimeType: 'text/markdown', text: tocMarkdown + doc.content }],
    };
  }
}
