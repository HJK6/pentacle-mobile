import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { VideoSendRows } from '../src/components/VideoSendRows';

const mockCancel=jest.fn(async(_entry:unknown)=>{});
const mockRetry=jest.fn(async(_entry:unknown)=>{});
let mockProgress:number|undefined=42;
const mockRow={kind:'video',id:'one',file:{name:'movie.mov',durationMs:15000,bytes:4000000},caption:'a short film',
  target:{kind:'agent',id:'agent'}};
const mockSnapshot={entries:[mockRow]};
jest.mock('../src/services/outboxStore',()=>({outboxStore:{subscribe:()=>()=>{},snapshot:()=>mockSnapshot}}));
jest.mock('../src/services/operatorVideoSend',()=>({
  waitsIn:jest.requireActual('../src/services/operatorVideoSend').waitsIn,
  subscribeVideoWork:()=>()=>{},videoProgress:()=>mockProgress,
  cancelVideo:(entry:unknown)=>mockCancel(entry),retryVideo:(entry:unknown)=>mockRetry(entry),
}));
jest.mock('../src/services/pentacleStream',()=>({usePentacleStreamSelectorWhen:()=>false,chatRegistrationError:()=>'The thread’s agent changed.'}));
jest.mock('../src/services/attachmentFetch',()=>({}));
test('progress and recovery belong only to the original conversation',()=>{
  const view=(streamId:string)=><VideoSendRows destination={{streamId}} accent="black" />;
  const result=render(view('elsewhere'));
  expect(screen.queryByText('a short film')).toBeNull();
  result.rerender(view('agent'));
  expect(screen.getByText('a short film')).toBeTruthy();
  expect(screen.getByText('Sending')).toBeTruthy();
  expect(screen.queryByText(/%|Uploading|Preparing/)).toBeNull();
  mockProgress=100;
  result.rerender(view('agent'));
  expect(screen.getByText('Sending')).toBeTruthy();
  expect(screen.queryByText(/%|Uploading|Preparing/)).toBeNull();
  fireEvent.press(screen.getByLabelText('Cancel and delete'));
  expect(mockCancel).toHaveBeenCalledWith(mockRow);
  mockProgress=undefined;
  result.rerender(view('agent'));
  expect(screen.queryByText(/Failed|unconfirmed|unavailable/i)).toBeNull();
  expect(mockRetry).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Retry sending'));
  expect(mockRetry).toHaveBeenCalledWith(mockRow);
});

test('a video refused because the agent changed says so in both composers of its thread',()=>{
  mockProgress=undefined;
  const row=mockRow as Record<string,any>, target=row.target;
  row.target={...target,thread:'t1'};
  try {
    const result=render(<VideoSendRows destination={{threadId:'t1'}} accent="black" />);
    expect(screen.getByText('a short film')).toBeTruthy();
    expect(screen.queryByText('The thread’s agent changed.')).toBeNull();
    row.error='chat_agent_changed';
    for (const destination of [{threadId:'t1'},{streamId:'next',thread:'t1'}]) {
      result.rerender(<VideoSendRows destination={destination} accent="black" />);
      expect(screen.getByText('The thread’s agent changed.')).toBeTruthy();
      expect(screen.getByLabelText('Retry sending')).toBeTruthy();
    }
    result.rerender(<VideoSendRows destination={{threadId:'t2'}} accent="black" />);
    expect(screen.queryByText('a short film')).toBeNull();
  } finally {row.target=target; delete row.error;}
});
