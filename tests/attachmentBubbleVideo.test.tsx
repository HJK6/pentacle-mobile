// Videos in chat: a film row is a film, not an unsupported file (not yet run).
import React from 'react';
import { render } from '@testing-library/react-native';
jest.mock('react-native-webview', () => ({ WebView: require('react-native').View }));
jest.mock('../src/services/pentacleStream', () => ({ getHostedDashboardPolicy: () => null, fetchBlobBase64: jest.fn() }));
import { AttachmentBubble } from '../src/components/AttachmentBubble';

const fixture = require('../pentacle-chat-core/tests/fixtures/chat_video_attachment_v1.json');

for (const row of fixture.valid) {
  test(`a film row before its still arrives shows name, length and size: ${row.name}`, () => {
    const ui = render(<AttachmentBubble kind="file" attachment={row.attachment} uri="" testID="f" borderColor="#444" onPress={jest.fn()} />);
    expect(ui.queryByText('Unsupported attachment')).toBeNull();
    expect(ui.getByText(row.expect_filename)).toBeTruthy();
    expect(ui.getByText(row.expect_labels.join(' · '))).toBeTruthy();
    expect(ui.getByLabelText(`Play ${row.expect_filename}`)).toBeTruthy();
  });
}
for (const row of fixture.invalid) {
  test(`a refused film row stays the unsupported attachment: ${row.name}`, () => {
    const ui = render(<AttachmentBubble kind="file" attachment={row.attachment} uri="" testID="f" borderColor="#444" onPress={jest.fn()} />);
    expect(ui.queryByTestId('f-video')).toBeNull();
  });
}
