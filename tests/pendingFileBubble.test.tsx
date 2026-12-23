// The operator's own document row before the daemon's copy arrives (wave 2 of
// spec_pentacle_mobile__chat_file_attachments_2026_12): name and size, no local
// path and no Save; the echo turns the same bubble into the ordinary file bubble.
// Made-up names and sizes only.
import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { Image } from 'react-native';
const mockShare = jest.fn();
jest.mock('../src/services/fileAttachmentShare', () => ({
  downloadAndShareAttachment: (...args: unknown[]) => mockShare(...args),
  FILE_ATTACHMENT_MAX_BYTES: 25 * 1024 * 1024,
  fileType: (mime: string) => (mime === 'application/pdf' ? { extension: 'pdf' } : mime === 'text/csv' ? { extension: 'csv' } : undefined),
  fileDisplayName: (a: any) => a.filename || 'attachment.pdf',
}));
import { AttachmentBubble } from '../src/components/AttachmentBubble';

const KEY = 'b'.repeat(64);
const sent = { key: KEY, mime: 'application/pdf', filename: 'Fixture plan.pdf', size: 2048 };
const props = { kind: 'file' as const, uri: 'file:///var/mobile/cache/composer-documents/k1-ab12.pdf', testID: 'fixture-row', borderColor: '#444', onPress: jest.fn() };
beforeEach(() => { jest.clearAllMocks(); mockShare.mockResolvedValue(undefined); });

const text = (ui: ReturnType<typeof render>) => JSON.stringify(ui.toJSON());

test('a sending or failed document row shows its name and size, no local path and no Save', () => {
  const ui = render(<AttachmentBubble {...props} attachment={sent} pending />);
  expect(ui.getByTestId('fixture-row-file-pending')).toBeTruthy();
  expect(ui.getByText('Fixture plan.pdf')).toBeTruthy();
  expect(ui.getByText('2.0 KB')).toBeTruthy();
  expect(ui.queryByTestId('fixture-row-file-share')).toBeNull();
  expect(ui.queryByText('Save a copy or share')).toBeNull();
  expect(ui.UNSAFE_queryByType(Image)).toBeNull();
  expect(text(ui)).not.toContain('file:///');
  expect(text(ui)).not.toContain('composer-documents');
  expect(mockShare).not.toHaveBeenCalled();
});

test('the composer\'s local descriptor is pending even without the flag', () => {
  const ui = render(<AttachmentBubble {...props} attachment={{ key: 'local:document:0', mime: 'text/csv', filename: 'parts list.csv', size: 18 }} />);
  expect(ui.getByText('parts list.csv')).toBeTruthy();
  expect(ui.getByText('18 B')).toBeTruthy();
  expect(ui.queryByTestId('fixture-row-file-share')).toBeNull();
});

test('a name never shows a folder, only its last part', () => {
  const ui = render(<AttachmentBubble {...props} attachment={{ ...sent, filename: 'folder/inner\\Fixture plan.pdf' }} pending />);
  expect(ui.getByText('Fixture plan.pdf')).toBeTruthy();
  expect(text(ui)).not.toContain('folder');
});

test('the daemon\'s echo turns the same row into one file bubble with Save', async () => {
  const ui = render(<AttachmentBubble {...props} attachment={sent} pending />);
  ui.rerender(<AttachmentBubble {...props} attachment={sent} pending={false} />);
  expect(ui.queryByTestId('fixture-row-file-pending')).toBeNull();
  expect(ui.getAllByText('Fixture plan.pdf')).toHaveLength(1);
  fireEvent.press(ui.getByTestId('fixture-row-file-share'));
  await waitFor(() => expect(mockShare).toHaveBeenCalledWith(sent, expect.anything()));
});

test('a photo row is not affected by the pending flag', () => {
  const ui = render(<AttachmentBubble uri="file:///var/mobile/cache/photo.jpg" width={10} height={10} testID="fixture-photo" borderColor="#444" onPress={jest.fn()} pending />);
  expect(ui.queryByTestId('fixture-photo-file-pending')).toBeNull();
});
