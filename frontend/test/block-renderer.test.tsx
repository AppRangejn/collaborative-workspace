import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BlockRenderer } from '@/components/content/block-renderer';
import type { Block } from '@/lib/api/contracts';

const blocks: Block[] = [
  { id: 'h', type: 'heading', level: 2, content: [{ text: 'Release notes' }] },
  {
    id: 'p',
    type: 'paragraph',
    content: [
      { text: 'Read ' },
      { text: 'the docs', href: 'https://example.com/docs', marks: ['bold'] },
      { text: ' or ' },
      { text: 'this', href: 'javascript:alert(1)' },
      { text: ' <script>alert(1)</script>' },
    ],
  },
  { id: 't', type: 'taskList', items: [{ depth: 0, checked: true, content: [{ text: 'Ship it' }] }] },
  { id: 'c', type: 'codeBlock', language: 'ts', code: 'const a = 1;' },
  { id: 'i', type: 'image', attachmentId: '0190a6f0-0000-7000-8000-000000000001', alt: 'Diagram' },
];

describe('BlockRenderer', () => {
  it('renders every block type with semantic markup', () => {
    render(<BlockRenderer blocks={blocks} imageSrc={(id) => `/img/${id}`} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Release notes' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Task status' })).toBeChecked();
    expect(screen.getByText('const a = 1;').tagName).toBe('CODE');
    expect(screen.getByRole('img', { name: 'Diagram' })).toHaveAttribute('src', '/img/0190a6f0-0000-7000-8000-000000000001');
  });

  it('only links safe protocols and never interprets text as HTML', () => {
    const { container } = render(<BlockRenderer blocks={blocks} imageSrc={() => '/x'} />);
    expect(screen.getByRole('link', { name: 'the docs' })).toHaveAttribute('href', 'https://example.com/docs');
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
  });
});
