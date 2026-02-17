import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Document } from './entities/document.entity';
import { TableOfContentsItem } from './entities/document.entity';

const SLUG_REGEX = /[^a-z0-9]+/gi;

/** Build slug from title */
export function slugify(title: string): string {
  return title.trim().replace(SLUG_REGEX, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase();
}

/** Extract TOC from markdown content (/#+\s+(.+)/g) and assign anchor ids */
export function extractTableOfContents(content: string): TableOfContentsItem[] {
  const lines = content.split('\n');
  const items: TableOfContentsItem[] = [];
  const stack: { item: TableOfContentsItem; level: number }[] = [];

  for (const line of lines) {
    const match = line.match(/^(#{1,6})\s+(.+)$/);
    if (!match) continue;
    const level = match[1].length;
    const title = match[2].trim();
    const id = slugify(title);
    const item: TableOfContentsItem = { id, title, level, children: [] };

    while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
    if (stack.length === 0) {
      items.push(item);
      stack.push({ item, level });
    } else {
      const parent = stack[stack.length - 1].item;
      if (!parent.children) parent.children = [];
      parent.children.push(item);
      stack.push({ item, level });
    }
  }
  return items;
}

export interface CreateDocumentDto {
  projectName: string;
  title: string;
  content: string;
  slug?: string;
}

export interface ListDocumentsDto {
  projectName: string;
  limit?: number;
  offset?: number;
}

export interface SearchDocumentsDto {
  projectName: string;
  query: string;
  useRegex?: boolean;
  limit?: number;
  offset?: number;
}

export interface SearchResultRow {
  id: string;
  projectName: string;
  title: string;
  slug: string;
  snippet: string;
  rank?: number;
}

@Injectable()
export class DocumentsService {
  constructor(
    @InjectRepository(Document)
    private readonly repo: Repository<Document>,
  ) {}

  async create(dto: CreateDocumentDto): Promise<Document> {
    const slug = dto.slug ?? slugify(dto.title);
    const tableOfContents = extractTableOfContents(dto.content);
    const doc = this.repo.create({
      projectName: dto.projectName.trim(),
      title: dto.title.trim(),
      slug,
      content: dto.content,
      tableOfContents: tableOfContents.length > 0 ? tableOfContents : null,
    });
    return this.repo.save(doc);
  }

  async list(params: ListDocumentsDto): Promise<{ documents: Document[]; total: number }> {
    const { projectName, limit = 50, offset = 0 } = params;
    const [documents, total] = await this.repo.findAndCount({
      where: { projectName },
      order: { updatedAt: 'DESC' },
      take: Math.min(limit, 100),
      skip: offset,
      select: ['id', 'projectName', 'title', 'slug', 'tableOfContents', 'createdAt', 'updatedAt'],
    });
    return { documents, total };
  }

  async search(params: SearchDocumentsDto): Promise<{ results: SearchResultRow[]; total: number }> {
    const { projectName, query, useRegex = false, limit = 20, offset = 0 } = params;
    const take = Math.min(limit, 50);

    if (useRegex) {
      return this.searchRegex(projectName, query, take, offset);
    }
    return this.searchFullText(projectName, query, take, offset);
  }

  private async searchRegex(
    projectName: string,
    pattern: string,
    limit: number,
    offset: number,
  ): Promise<{ results: SearchResultRow[]; total: number }> {
    const qb = this.repo
      .createQueryBuilder('d')
      .where('d.project_name = :projectName', { projectName })
      .andWhere('d.content ~ :pattern', { pattern });
    const total = await qb.getCount();
    const rows = await qb
      .select(['d.id', 'd.projectName', 'd.title', 'd.slug'])
      .addSelect('SUBSTRING(d.content FROM 1 FOR 300)', 'snippet')
      .orderBy('d.updated_at', 'DESC')
      .take(limit)
      .skip(offset)
      .getRawMany();
    const results: SearchResultRow[] = rows.map((r: Record<string, unknown>) => ({
      id: r.d_id as string,
      projectName: r.d_project_name as string,
      title: r.d_title as string,
      slug: r.d_slug as string,
      snippet: String(r.snippet ?? '').replace(/\s+/g, ' ').trim(),
    }));
    return { results, total };
  }

  private async searchFullText(
    projectName: string,
    query: string,
    limit: number,
    offset: number,
  ): Promise<{ results: SearchResultRow[]; total: number }> {
    const qb = this.repo
      .createQueryBuilder('d')
      .where('d.project_name = :projectName', { projectName })
      .andWhere(
        `to_tsvector('simple', d.content) @@ plainto_tsquery('simple', :query)`,
        { query },
      );
    const total = await qb.getCount();
    const rows = await qb
      .select(['d.id', 'd.projectName', 'd.title', 'd.slug'])
      .addSelect(
        `ts_headline('simple', d.content, plainto_tsquery('simple', :query), 'MaxWords=35, MinWords=15, StartSel=**, StopSel=**')`,
        'snippet',
      )
      .addSelect(
        `ts_rank(to_tsvector('simple', d.content), plainto_tsquery('simple', :query))`,
        'rank',
      )
      .orderBy('rank', 'DESC')
      .take(limit)
      .skip(offset)
      .getRawMany();
    const results: SearchResultRow[] = rows.map((r) => ({
      id: r.d_id,
      projectName: r.d_project_name,
      title: r.d_title,
      slug: r.d_slug,
      snippet: (r.snippet ?? '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim(),
      rank: parseFloat(r.rank),
    }));
    return { results, total };
  }

  async getById(id: string): Promise<Document | null> {
    return this.repo.findOne({ where: { id } });
  }

  async getBySlug(projectName: string, slug: string): Promise<Document | null> {
    return this.repo.findOne({ where: { projectName, slug } });
  }

  async listProjects(): Promise<{ projectName: string; documentCount: number }[]> {
    const rows = await this.repo
      .createQueryBuilder('d')
      .select('d.project_name', 'projectName')
      .addSelect('COUNT(*)', 'documentCount')
      .groupBy('d.project_name')
      .orderBy('"documentCount"', 'DESC')
      .getRawMany();
    return rows.map((r: Record<string, unknown>) => ({
      projectName: String(r.projectname ?? r.projectName ?? ''),
      documentCount: parseInt(String(r.documentcount ?? r.documentCount ?? 0), 10),
    }));
  }

  /** Get content for a specific section (by anchor id) to minimize token usage */
  getSectionContent(doc: Document, sectionId: string): string | null {
    const findIn = (items: TableOfContentsItem[]): TableOfContentsItem | null => {
      for (const item of items) {
        if (item.id === sectionId) return item;
        if (item.children) {
          const found = findIn(item.children);
          if (found) return found;
        }
      }
      return null;
    };
    const toc = doc.tableOfContents ?? [];
    const section = findIn(toc);
    if (!section) return null;

    const lines = doc.content.split('\n');
    let inSection = false;
    let sectionLevel = section.level;
    const result: string[] = [];

    for (const line of lines) {
      const heading = line.match(/^(#{1,6})\s+(.+)$/);
      if (heading) {
        const level = heading[1].length;
        const title = heading[2].trim();
        const id = slugify(title);
        if (id === sectionId) {
          inSection = true;
          sectionLevel = level;
          result.push(line);
          continue;
        }
        if (inSection && level <= sectionLevel) break;
        if (inSection) result.push(line);
        continue;
      }
      if (inSection) result.push(line);
    }
    return result.length ? result.join('\n') : null;
  }
}
