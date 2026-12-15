import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Composer } from '@/components/document/comments-panel';

vi.mock('@/lib/api/browser', () => ({ browserApi: {} }));

const reviewer = { id: 'user-2', name: 'Reviewer' };
const nextFrames = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('comment composer mentions', () => {
  it('keeps typing after a picked mention in order, even once animation frames have run', async () => {
    const user = userEvent.setup();
    render(<Composer placeholder="Comment" mentionCandidates={[reviewer]} onSubmit={async () => undefined} />);
    const composer = screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Comment' });

    await user.click(composer);
    await user.keyboard('Please check @Rev');
    expect(screen.getByRole('option', { name: '@Reviewer' })).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(composer.value).toBe('Please check @Reviewer ');
    expect(composer.selectionStart).toBe('Please check @Reviewer '.length);

    // Regression: the caret used to be placed in a requestAnimationFrame, which could run after the user had
    // already typed on, jumping the caret back behind the mention ("@Reviewer unchbefore la").
    await user.keyboard('before la');
    await nextFrames();
    await user.keyboard('unch');

    expect(composer.value).toBe('Please check @Reviewer before launch');
    expect(screen.getByText('Will notify 1 person')).toBeTruthy();
  });
});
