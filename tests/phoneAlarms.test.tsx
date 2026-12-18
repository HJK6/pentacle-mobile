import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { FormattedAssistantText } from '../app/pentacle/session/[streamId]';
import PhoneAlarms from '../src/components/PhoneAlarms';
import { alarmModule } from '../modules/pentacle-alarms';

jest.mock('../modules/pentacle-alarms', () => ({ alarmModule: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const native = { list: jest.fn(), setAlarm: jest.fn(), cancel: jest.fn() };
beforeEach(() => {
  jest.clearAllMocks();
  (alarmModule as jest.Mock).mockReturnValue(native);
  native.list.mockResolvedValue({ status: 'new' });
  native.setAlarm.mockResolvedValue('Nap · 14:00');
});
async function open() {
  render(<PhoneAlarms />);
  fireEvent.press(screen.getByText('Alarms'));
  await screen.findByText('Done');
  await act(async () => {});
}
const fence = (text: string) => ['```pentacle-alarm', text, '```'].join('\n');

it.each(['nap 0', 'nap 721', 'once 24:00', 'daily 01:60', 'once 8:15', 'nap 2\nnap 3', 'cancel all'])(
  'leaves malformed suggestions inert: %s', input => {
    render(<FormattedAssistantText text={fence(input)} />);
    expect(screen.queryByText('Review alarm')).toBeNull();
    expect(alarmModule).not.toHaveBeenCalled();
  });

it('requires a completed suggestion and local set press, including on replay', async () => {
  const view = render(<FormattedAssistantText text={fence('daily 07:35').slice(0, -3)} />);
  expect(screen.queryByText('Review alarm')).toBeNull();
  view.rerender(<FormattedAssistantText text={fence('daily 07:35')} />);
  expect(alarmModule).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Review alarm'));
  const set = await screen.findByText('Set alarm · Every day at 07:35');
  expect(native.setAlarm).not.toHaveBeenCalled();
  native.setAlarm.mockResolvedValueOnce('Daily · 07:35');
  fireEvent.press(set);
  await screen.findByText('Scheduled · Daily · 07:35');
  expect(native.setAlarm).toHaveBeenCalledWith('daily', 455);
  view.unmount();
  render(<FormattedAssistantText text={fence('daily 07:35')} />);
  expect(native.setAlarm).toHaveBeenCalledTimes(1);
});

it('validates clock input, schedules midnight and cancels by OS id', async () => {
  await open();
  fireEvent.press(screen.getByText('Once'));
  const field = screen.getByLabelText('Local time');
  fireEvent.changeText(field, '2499');
  fireEvent.press(screen.getByText('Enter a valid time'));
  expect(native.setAlarm).not.toHaveBeenCalled();
  fireEvent.changeText(field, '0000');
  native.setAlarm.mockResolvedValueOnce('Once · 00:00');
  native.list.mockResolvedValueOnce({ status: 'ready', alarms: [{ id: 'abc', label: 'Once · 00:00' }] });
  fireEvent.press(screen.getByText('Set alarm · Next 00:00'));
  fireEvent.press(await screen.findByLabelText('Cancel Once · 00:00'));
  await screen.findByText('Alarm canceled');
  expect(native.setAlarm).toHaveBeenCalledWith('once', 0);
  expect(native.cancel).toHaveBeenCalledWith('abc');
});

it('guards a double tap during consent and keeps the receipt when list refresh fails', async () => {
  await open();
  let finish!: (value: string) => void;
  native.setAlarm.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; }));
  native.list.mockRejectedValueOnce(new Error());
  const set = screen.getByText('Set alarm · Nap for 20 min');
  act(() => { fireEvent.press(set); fireEvent.press(set); });
  expect(native.setAlarm).toHaveBeenCalledTimes(1);
  expect(native.setAlarm).toHaveBeenCalledWith('nap', 20);
  expect(screen.queryByText(/Scheduled/)).toBeNull();
  await act(async () => finish('Nap · 14:00'));
  expect(screen.getByText('Scheduled · Nap · 14:00')).toBeTruthy();
  fireEvent.press(screen.getByText(/Retry/));
  await screen.findByText('Nap');
  expect(native.setAlarm).toHaveBeenCalledTimes(1);
});

it('provides Settings recovery after denied permission', async () => {
  await open();
  native.setAlarm.mockResolvedValueOnce(null);
  native.list.mockResolvedValueOnce({ status: 'denied' });
  fireEvent.press(screen.getByText(/Set alarm/));
  await screen.findByText('Open Settings');
  expect(screen.getByText(/No alarm set/)).toBeTruthy();
  expect(screen.queryByText(/Scheduled/)).toBeNull();
});

it('does not claim success on an uncertain write', async () => {
  await open();
  native.setAlarm.mockRejectedValueOnce(new Error());
  fireEvent.press(screen.getByText(/Set alarm/));
  await screen.findByText(/Change unconfirmed/);
  expect(native.setAlarm).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Scheduled/)).toBeNull();
});

it('shows unavailability without a notification fallback', async () => {
  (alarmModule as jest.Mock).mockReturnValue(null);
  await open();
  expect(screen.getByText(/require iOS 26/)).toBeTruthy();
  expect(screen.queryByText(/Set alarm/)).toBeNull();
});
