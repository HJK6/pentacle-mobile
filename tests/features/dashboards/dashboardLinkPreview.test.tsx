import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { DashboardLinkPreview } from '../../../src/features/dashboards/DashboardLinkPreview';

const designTarget = { project_id: 'delivery', design_id: 'delivery-board', view_id: 'prototype' };
const picture = 'file:///tmp/sample-picture.png';

// The Design snapshots were recorded from the Design-only preview before it was generalised.
describe('Design link, unchanged', () => {
  test.each([
    ['preview with picture', { dashboard: 'design', target: designTarget, title: 'Fixture prototype', subtitle: 'Delivery board' }, 'Caption', picture],
    ['preview without picture or subtitle', { dashboard: 'design', target: designTarget }, 'Caption', undefined],
    ['captionless preview', { dashboard: 'design', target: designTarget }, '', undefined],
    ['Home chip', { dashboard: 'design' }, 'Caption', picture],
  ] as const)('%s', (_case, link, caption, imageUri) => {
    const tree = render(<DashboardLinkPreview link={link as never} caption={caption} imageUri={imageUri} onOpen={() => {}} />).toJSON();
    expect(tree).toMatchSnapshot();
  });
});

describe('catalog dashboard link', () => {
  const name = 'Sample Models';

  test('with a picture and title: the preview form, its picture, title and "Name · subtitle"', () => {
    const open = jest.fn();
    const onImageError = jest.fn();
    render(<DashboardLinkPreview link={{ dashboard: 'sample-models', target: { path: ['project', 'model'] }, title: 'Sample model', subtitle: 'Sample project' }}
      name={name} caption="Caption" imageUri={picture} onOpen={open} onImageError={onImageError} />);
    const card = screen.getByTestId('dashboard-link-preview');
    expect(card.props.accessibilityLabel).toBe('Open Sample Models: Sample model');
    expect(screen.getByTestId('dashboard-link-image').props.source).toEqual({ uri: picture });
    expect(screen.getByText('Sample model')).toBeTruthy();
    expect(screen.getByText('Sample Models · Sample project')).toBeTruthy();
    fireEvent.press(card);
    expect(open).toHaveBeenCalledTimes(1);
    // A picture that fails leaves the text preview, still opening the dashboard.
    fireEvent(screen.getByTestId('dashboard-link-image'), 'error');
    expect(onImageError).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('dashboard-link-image')).toBeNull();
    fireEvent.press(screen.getByTestId('dashboard-link-preview'));
    expect(open).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('design-link-preview')).toBeNull();
  });

  test('with a title and no picture: the text preview with the name alone on its line', () => {
    render(<DashboardLinkPreview link={{ dashboard: 'sample-models', title: 'Sample model' }} name={name} caption="Caption" onOpen={() => {}} />);
    expect(screen.getByTestId('dashboard-link-preview')).toBeTruthy();
    expect(screen.queryByTestId('dashboard-link-image')).toBeNull();
    expect(screen.getByText('Sample model')).toBeTruthy();
    expect(screen.getByText('Sample Models')).toBeTruthy();
  });

  test.each([
    ['the caption', 'Caption', 'Caption'],
    ['the name with no caption', '  ', 'Sample Models'],
  ])('with a picture and no title: the preview titled by %s', (_case, caption, title) => {
    render(<DashboardLinkPreview link={{ dashboard: 'sample-models' }} name={name} caption={caption} imageUri={picture} onOpen={() => {}} />);
    expect(screen.getByTestId('dashboard-link-preview').props.accessibilityLabel).toBe(`Open Sample Models: ${title}`);
    expect(screen.getByTestId('dashboard-link-image')).toBeTruthy();
  });

  test('with neither: a chip with the name that opens the dashboard', () => {
    const open = jest.fn();
    render(<DashboardLinkPreview link={{ dashboard: 'sample-view', subtitle: 'ignored on a chip' }} name="Sample View" caption="Dashboard: sample-view" onOpen={open} />);
    const chip = screen.getByTestId('dashboard-link-chip');
    expect(chip.props.accessibilityLabel).toBe('Open Sample View');
    expect(screen.getByText('Sample View')).toBeTruthy();
    expect(screen.queryByText(/ignored/)).toBeNull();
    fireEvent.press(chip);
    expect(open).toHaveBeenCalledTimes(1);
  });

  test('a catalog board that happens to be named Design is drawn as that board, not as Design', () => {
    render(<DashboardLinkPreview link={{ dashboard: 'sample-view' }} name="Design" caption="" onOpen={() => {}} />);
    expect(screen.getByTestId('dashboard-link-chip').props.accessibilityLabel).toBe('Open Design');
    expect(screen.queryByTestId('design-link-chip')).toBeNull();
  });
});
