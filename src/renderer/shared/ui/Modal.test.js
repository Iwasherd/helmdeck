import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import Modal from './Modal.svelte';

afterEach(() => cleanup());

describe('Modal', () => {
  it('renders the title when open and closes on backdrop click', async () => {
    const onClose = vi.fn();
    const { container, queryByText } = render(Modal, { props: { open: true, title: 'Hi', onClose } });
    expect(queryByText('Hi')).toBeTruthy();
    await fireEvent.click(container.querySelector('.fixed')); // backdrop overlay
    expect(onClose).toHaveBeenCalled();
  });

  it('renders nothing when closed', () => {
    const { container } = render(Modal, { props: { open: false, title: 'Hi' } });
    expect(container.querySelector('.fixed')).toBeNull();
  });
});
