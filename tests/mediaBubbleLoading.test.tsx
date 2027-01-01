import React from 'react';
import { Image, Platform } from 'react-native';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { MediaBubble } from '../src/components/MediaBubble';
const props = { onPress: () => {}, testID: 'photo', borderColor: '#fff' };
test('genuinely loading, decoded and error states remain distinct', () => {
 render(<MediaBubble {...props} uri="file:///fixture-a.png" />);
 expect(screen.getByTestId('photo-loading')).toBeTruthy();
 fireEvent(screen.getByTestId('photo-img'), 'loadStart');
 fireEvent(screen.getByTestId('photo-img'), 'load');
 expect(screen.queryByTestId('photo-loading')).toBeNull();
});
test('cached decode completion cannot be reversed by late loadStart for the same source', () => {
 render(<MediaBubble {...props} uri="file:///fixture-a.png" />);
 fireEvent(screen.getByTestId('photo-img'), 'load');
 fireEvent(screen.getByTestId('photo-img'), 'loadStart');
 expect(screen.queryByTestId('photo-loading')).toBeNull();
});
test('a new source leaves prior broken state and begins loading', () => {
 const view=render(<MediaBubble {...props} uri="file:///fixture-a.png" />);
 fireEvent(screen.getByTestId('photo-img'), 'error');
 expect(screen.getByTestId('photo-broken')).toBeTruthy();
 view.rerender(<MediaBubble {...props} uri="file:///fixture-b.png" />);
 expect(screen.queryByTestId('photo-broken')).toBeNull();
 expect(screen.getByTestId('photo-loading')).toBeTruthy();
});

test('stale completion cannot settle a replacement source, and a rerender preserves its decoded state', () => {
  const view = render(<MediaBubble {...props} uri="file:///old.png" />);
  const oldLoad = screen.getByTestId('photo-img').props.onLoad;
  view.rerender(<MediaBubble {...props} uri="file:///new.png" />);
  oldLoad();
  expect(screen.getByTestId('photo-loading')).toBeTruthy();
  fireEvent(screen.getByTestId('photo-img'), 'load');
  view.rerender(<MediaBubble {...props} uri="file:///new.png" width={200} height={100} />);
  expect(screen.queryByTestId('photo-loading')).toBeNull();
});
test('empty source shows the fallback and a decoded photo still opens the viewer', () => {
  const onPress = jest.fn();
  const view = render(<MediaBubble {...props} uri="" onPress={onPress} />);
  expect(screen.getByTestId('photo-broken')).toBeTruthy();
  expect(screen.queryByTestId('photo-loading')).toBeNull();
  view.rerender(<MediaBubble {...props} uri="https://example.test/photo.png" onPress={onPress} />);
  fireEvent(screen.getByTestId('photo-img'), 'load');
  fireEvent.press(screen.getByTestId('photo'));
  expect(onPress).toHaveBeenCalledTimes(1);
});


test('native inline image stays individually accessible and opens from VoiceOver', () => {
  const onPress = jest.fn();
  render(<MediaBubble {...props} uri="file:///synthetic.png" onPress={onPress} />);
  expect(screen.getByTestId('photo').props.accessible).toBe(false);
  const image = screen.getByTestId('photo-img');
  expect(image.props.accessible).toBe(true);
  expect(image.props.accessibilityRole).toBe('button');
  expect(image.props.accessibilityLabel).toBe('Open attached image');
  fireEvent(image, 'accessibilityTap');
  expect(onPress).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByTestId('photo'));
  expect(onPress).toHaveBeenCalledTimes(2);
});


test('Android retains its accessible touchable activation target', () => {
  const os = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const onPress = jest.fn();
    render(<MediaBubble {...props} uri="file:///synthetic.png" onPress={onPress} />);
    expect(screen.getByTestId('photo').props.accessible).toBe(true);
    expect(screen.getByTestId('photo-img').props.accessible).toBe(false);
    expect(screen.getByTestId('photo-img').props.onAccessibilityTap).toBeUndefined();
    fireEvent.press(screen.getByTestId('photo'));
    expect(onPress).toHaveBeenCalledTimes(1);
  } finally { os.restore(); }
});


test('failed or empty image keeps a labelled accessible fallback tap target', () => {
  const onPress = jest.fn();
  const view=render(<MediaBubble {...props} uri="file:///synthetic.png" onPress={onPress} />);
  fireEvent(screen.getByTestId('photo-img'), 'error');
  expect(screen.queryByTestId('photo-img')).toBeNull();
  expect(screen.getByTestId('photo').props.accessible).toBe(true);
  expect(screen.getByTestId('photo').props.accessibilityLabel).toBe('Attached image unavailable');
  fireEvent.press(screen.getByTestId('photo'));
  expect(onPress).toHaveBeenCalledTimes(1);
  view.rerender(<MediaBubble {...props} uri="" onPress={onPress} />);
  expect(screen.getByTestId('photo').props.accessible).toBe(true);
  expect(screen.getByTestId('photo').props.accessibilityRole).toBe('button');
});

test('a drawn photo stays until its replacement is drawn, so that an accepted photo never disappears', () => {
  const view = render(<MediaBubble {...props} uri="file:///picked.png" />);
  const images = () => view.UNSAFE_getAllByType(Image);
  fireEvent(screen.getByTestId('photo-img'), 'load');
  const picked = images()[0];
  view.rerender(<MediaBubble {...props} uri="https://example.test/photo.png" />);
  // The same native picture, not a second one of the same file: that would start empty too.
  expect(images().map(image => image.props.source.uri)).toEqual(['file:///picked.png', 'https://example.test/photo.png']);
  expect(images()[0]).toBe(picked);
  expect(screen.queryByTestId('photo-loading')).toBeNull();
  expect(screen.getAllByLabelText('Open attached image')).toHaveLength(1);
  fireEvent(screen.getByTestId('photo-img'), 'load');
  expect(images().map(image => image.props.source.uri)).toEqual(['https://example.test/photo.png']);
});

test('a replacement that fails is said, also after a drawn photo', () => {
  const onError = jest.fn();
  const view = render(<MediaBubble {...props} uri="file:///picked.png" onError={onError} />);
  fireEvent(screen.getByTestId('photo-img'), 'load');
  view.rerender(<MediaBubble {...props} uri="https://example.test/photo.png" onError={onError} />);
  fireEvent(screen.getByTestId('photo-img'), 'error');
  expect(screen.getByTestId('photo-broken')).toBeTruthy();
  expect(onError).toHaveBeenCalledTimes(1);
});
