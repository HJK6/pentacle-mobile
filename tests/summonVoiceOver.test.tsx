import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import SummonModal from '../src/components/SummonModal';
import { validateSpawnCatalog } from '../src/services/spawnCatalog';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');

function openDialog(onClose = jest.fn(), onRetryCatalog = jest.fn()) {
  const onPick = jest.fn();
  const model = { efforts: ['medium', 'high'] };
  const catalog = validateSpawnCatalog({
    schema_version: 'CatalogV1', catalog_version: 'navigation',
    profiles: { desktop_manual: { claude: ['opus', 'high'], codex: ['sol', 'high'] } },
    models: { claude: { opus: model }, codex: { sol: model } },
  });
  render(<SummonModal visible machines={[
    { host: 'hosta', title: 'Desktop', online: true },
    { host: 'hostb', title: 'Laptop', online: false },
  ]} catalog={catalog} catalogLoading={false} catalogError={null} submitting={false} submitError={null}
  onClose={onClose} onRetryCatalog={onRetryCatalog} onPick={onPick} />);
  return onPick;
}

// A grouped native ancestor can hide its children from VoiceOver even when
// a role query can still find them in the React tree.
function expectIndividualControls() {
  for (const control of screen.getAllByTestId(/^summon-(machine-(hosta|hostb)|provider-.+|model-.+|effort-.+|submit)$/)) {
    expect(control.props.accessible).toBe(true);
    for (let parent = control.parent; parent; parent = parent.parent) {
      if (typeof parent.type === 'string') expect(parent.props.accessible).not.toBe(true);
    }
  }
}

test('the dialog does not group the controls on either screen', () => {
  openDialog();
  expectIndividualControls();
  fireEvent.press(screen.getByTestId('summon-machine-hosta'));
  expectIndividualControls();
});

test('machines are individual buttons with their names and availability', () => {
  openDialog();
  expect(screen.getByRole('button', { name: 'Desktop' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Laptop' })).toBeDisabled();
});

test('the provider, model, effort and Start agent can each be reached and activated', async () => {
  const onPick = openDialog();
  fireEvent.press(screen.getByTestId('summon-machine-hosta'));
  expect(screen.getByRole('radio', { name: 'Codex', selected: true })).toBeEnabled();
  fireEvent.press(screen.getByRole('radio', { name: 'Claude' }));
  fireEvent.press(screen.getByRole('radio', { name: /Opus/i }));
  fireEvent.press(screen.getByRole('radio', { name: 'MEDIUM' }));
  expect(screen.getByRole('radio', { name: 'MEDIUM', selected: true })).toBeEnabled();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Start agent' })); });
  expect(onPick).toHaveBeenCalledWith('hosta', expect.objectContaining({ provider: 'claude', model: 'opus', effort: 'medium' }));
});

test.each([false, true])('VoiceOver escape only closes the dialog, machine chosen = %s', chosen => {
  const onClose = jest.fn();
  const onRetryCatalog = jest.fn();
  const onPick = openDialog(onClose, onRetryCatalog);
  if (chosen) fireEvent.press(screen.getByRole('button', { name: 'Desktop' }));
  const control = screen.getByRole('button', { name: chosen ? 'Start agent' : 'Desktop' });
  expect(onClose).not.toHaveBeenCalled();
  fireEvent(control, 'accessibilityEscape');
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onPick).not.toHaveBeenCalled();
  expect(onRetryCatalog).not.toHaveBeenCalled();
});
