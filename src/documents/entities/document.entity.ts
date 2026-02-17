import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export interface TableOfContentsItem {
  id: string;
  title: string;
  level: number; // 1 = h1, 2 = h2, ...
  children?: TableOfContentsItem[];
}

@Entity('documents')
@Index(['projectName', 'slug'], { unique: true })
@Index(['projectName'])
export class Document {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'project_name' })
  projectName: string;

  @Column()
  title: string;

  @Column({ unique: false })
  slug: string;

  @Column({ type: 'text' })
  content: string;

  /** Table of contents as JSON: [{ id, title, level, children? }] */
  @Column({ type: 'jsonb', nullable: true })
  tableOfContents: TableOfContentsItem[] | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
