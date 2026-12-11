export const INLINE_MARKS = ['bold', 'italic', 'strike', 'underline', 'code'] as const;
export type InlineMark = (typeof INLINE_MARKS)[number];

export interface TextRun {
  text: string;
  marks?: InlineMark[];
  href?: string;
}

export interface ListItem {
  depth: number;
  content: TextRun[];
}

export interface TaskItem extends ListItem {
  checked: boolean;
}

export type Block =
  | { id: string; type: 'paragraph'; content: TextRun[] }
  | { id: string; type: 'heading'; level: 1 | 2 | 3; content: TextRun[] }
  | { id: string; type: 'bulletList'; items: ListItem[] }
  | { id: string; type: 'taskList'; items: TaskItem[] }
  | { id: string; type: 'codeBlock'; language: string | null; code: string }
  | { id: string; type: 'image'; attachmentId: string; alt: string };

export type BlockType = Block['type'];

export interface DocumentContent {
  title: string;
  blocks: Block[];
  text: string;
  description: string;
}
