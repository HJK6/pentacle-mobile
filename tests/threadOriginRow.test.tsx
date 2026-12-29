import React from 'react';
import { processColor, StyleSheet, Text } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { getActiveTheme } from '../constants/themes';
import { OriginContext, ThreadOriginRow } from '../src/components/chat/ThreadOriginRow';

const parseBackground = require('react-native/Libraries/StyleSheet/processBackgroundImage').default;

test.each(['named', 'quoted'])('%s reply paints the tint on the full text container as it grows', async kind => {
  const label = { id:'music', title:'Music composer', mark:'M1 5L9 2', color:'#55cfe7', writable:true };
  const parent = kind === 'quoted' ? { streamId:'home', messageId:'prompt', daemonSeq:1, preview:'Ready?' } : undefined;
  const row = (loaded: boolean, body: string, fontSize: number) =>
    <OriginContext.Provider value={{labels:new Map(loaded ? [[label.id, label]] : []), open:jest.fn(), quote:jest.fn(), reply:jest.fn()}}>
      <ThreadOriginRow origin={{direction:'from', threadId:label.id, parent}}>
        <Text style={{fontSize}}>{body}</Text>
      </ThreadOriginRow>
    </OriginContext.Provider>;
  const id = 'thread-' + kind + '-answer-music';
  const view = render(row(false, 'First line', 14));
  expect(screen.queryByTestId(id)).toBeNull();
  for (const [text, size] of [['First line', 14], ['First line\nSecond line\nThird line', 14], ['Larger text\nLast line', 26]] as const) {
    await view.rerender(row(true, text, size));
    const answer = screen.getByTestId(id);
    expect(within(answer).getByText(text)).toBeTruthy();
    const style = StyleSheet.flatten(answer.props.style);
    expect(style.borderLeftColor).toBe(label.color);
    expect(style.height).toBeUndefined();
    expect(parseBackground(style.experimental_backgroundImage)).toMatchObject([{
      type:'linear-gradient', direction:{type:'angle', value:90},
      colorStops:[{color:processColor('#55cfe71a')}, {color:processColor('#55cfe700')}],
    }]);
  }
});

test('an answer to a message without words keeps a way back to it, without quoting anything', async () => {
  const quote = jest.fn(), parent = { streamId:'home', messageId:'photo', daemonSeq:1 };
  render(<OriginContext.Provider value={{labels:new Map(), open:jest.fn(), quote, reply:jest.fn()}}>
    <ThreadOriginRow origin={{direction:'from', threadId:'music', title:'Music composer', handover:true, parent}}><Text>Use navy.</Text></ThreadOriginRow>
  </OriginContext.Provider>);
  expect(screen.getByText('Music composer')).toBeTruthy();
  expect(screen.queryByText(/[“”]|undefined|Original/)).toBeNull();
  fireEvent.press(screen.getByLabelText('Show original message in Music composer'));
  expect(quote).toHaveBeenCalledWith(parent, 'music');
});

test('a held message shows the lead state after the thread name in the same row', async () => {
  const label = { id:'music', title:'Music composer', mark:'M1 5L9 2', color:'#55cfe7', writable:false };
  const row = (duty?: { threadId:string; state:'waiting'|'working'|'acknowledged'|'answered' }) =>
    <OriginContext.Provider value={{labels:new Map([[label.id, label]]), open:jest.fn(), quote:jest.fn(), reply:jest.fn()}}>
      <ThreadOriginRow origin={{direction:'for', threadIds:[label.id]}} duty={duty}><Text>Fix it</Text></ThreadOriginRow>
    </OriginContext.Provider>;
  const view = await render(row());
  expect(screen.queryByTestId('thread-duty-music')).toBeNull();
  for (const [state, word] of [['waiting', 'Waiting'], ['working', 'Working'], ['acknowledged', 'Acknowledged'], ['answered', 'Answered']] as const) {
    await view.rerender(row({ threadId:label.id, state }));
    expect(screen.getByText('Music composer')).toBeTruthy();
    expect(screen.getByTestId('thread-duty-music')).toHaveTextContent('· ' + word);
  }
  await view.rerender(row({ threadId:'another', state:'working' }));
  expect(screen.queryByTestId('thread-duty-music')).toBeNull();
});

test('a named publication keeps its palette colour across older records and ignores unknown paint', async () => {
  const record = {id:'music', title:'Old title', mark:'M1 5L9 2', color:'#123456', writable:false};
  const row = (colorKey: string, loaded = false) =>
    <OriginContext.Provider value={{labels:new Map(loaded ? [[record.id, record]] : []), open:jest.fn(), quote:jest.fn(), reply:jest.fn()}}>
      <ThreadOriginRow origin={{direction:'from', threadId:record.id, title:'New title', colorKey}}>
        <Text>Message</Text>
      </ThreadOriginRow>
    </OriginContext.Provider>;
  const color = () => StyleSheet.flatten(screen.getByTestId('thread-named-answer-music').props.style).borderLeftColor;
  const view = await render(row('cyan'));
  expect(color()).toBe('#55cfe7');
  await view.rerender(row('cyan', true));
  expect(color()).toBe('#55cfe7');
  expect(screen.getByLabelText('Open New title')).toBeTruthy();
  expect(screen.queryByTestId('thread-reply-music')).toBeNull();
  await view.rerender(row('unknown', true));
  expect(color()).toBe(getActiveTheme().palette.muted);
});
