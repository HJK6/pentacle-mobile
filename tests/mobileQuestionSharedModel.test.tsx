import React, { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { PentacleNotification, PentacleQuestion } from 'pentacle-chat-core';

import {
  splitPromptHead,
  splitSentences,
  mobileQuestionAnswered,
  mobileQuestionItems,
  MobileQuestionOne,
  serializeMobileQuestionAnswer,
  useMobileQuestionFlow,
  type MobileQuestionDraft,
  type MobileQuestionEntry,
} from '../src/components/MobileQuestions';
import {
  buildDurableQuestionResolution,
  durableQuestionCardModel,
  isOpenAgentQuestionNotification,
} from '../src/services/agentQuestionNotifications';
import { buildNotificationResolvePayload } from '../src/services/pentacleStream';

const emptyDraft = (): MobileQuestionDraft => ({
  selectedIndices: [],
  note: '',
  customText: '',
  text: '',
  customOpen: false,
});

function choiceQuestion(overrides: Record<string, unknown> = {}): PentacleQuestion {
  return {
    header: 'Deploy lane',
    prompt: 'Which lane should run?',
    options: [
      { index: 1, label: 'Lane A', description: 'Safer rollout.' },
      { index: 2, label: 'Lane B' },
    ],
    ...overrides,
  } as PentacleQuestion;
}

function OneHarness({ question }: { question: PentacleQuestion }) {
  const [draft, setDraft] = useState(emptyDraft);
  const item = mobileQuestionItems(question)[0];
  return (
    <MobileQuestionOne
      entry={{ key: 'one', question: item, source: null }}
      draft={draft}
      accent="#3dff66"
      onChange={setDraft}
    />
  );
}


test('renders label plus optional description and nests notes inside the selected option', () => {
  render(<OneHarness question={choiceQuestion()} />);

  expect(screen.getByTestId('question-option-description-1')).toHaveTextContent('Safer rollout.');
  expect(screen.queryByTestId('question-option-description-2')).toBeNull();
  expect(screen.queryByTestId('question-note-0')).toBeNull();

  fireEvent.press(screen.getByTestId('question-option-1'));
  const note = screen.getByTestId('question-note-0');
  expect(note).toBeTruthy();
  expect(within(screen.getByTestId('question-option-container-1')).getByTestId('question-note-0')).toBe(note);
  expect(screen.queryByText('Deploy lane')).toBeNull();
});

test('choice questions without allow_custom still offer Custom and a note alone is not an answer', () => {
  render(<OneHarness question={choiceQuestion()} />);
  const item = mobileQuestionItems(choiceQuestion())[0];
  const noteOnly = { ...emptyDraft(), note: 'context only' };

  expect(screen.getByTestId('question-custom-toggle')).toBeTruthy();
  expect(mobileQuestionAnswered(item, noteOnly)).toBe(false);
  expect(serializeMobileQuestionAnswer(item, noteOnly)).toEqual({ note: 'context only' });
});

test('Custom is exclusive with predefined choices in the shared UI', () => {
  render(<OneHarness question={choiceQuestion({ allow_custom: true })} />);

  fireEvent.press(screen.getByTestId('question-option-1'));
  expect(screen.getByTestId('question-option-1').props.accessibilityState.checked).toBe(true);
  fireEvent.press(screen.getByTestId('question-custom-toggle'));
  expect(screen.getByTestId('question-option-1').props.accessibilityState.checked).toBe(false);
  expect(screen.getByTestId('question-custom-toggle').props.accessibilityState.checked).toBe(true);
  expect(screen.queryByTestId('question-note-0')).toBeNull();
  fireEvent.changeText(screen.getByTestId('question-custom-answer'), 'Another lane');
  fireEvent.press(screen.getByTestId('question-option-2'));
  expect(screen.getByTestId('question-option-2').props.accessibilityState.checked).toBe(true);
  expect(screen.getByTestId('question-custom-toggle').props.accessibilityState.checked).toBe(false);
  expect(screen.queryByTestId('question-custom-answer')).toBeNull();
  expect(screen.getByTestId('question-note-0').props.value).toBe('Another lane');
  fireEvent.press(screen.getByTestId('question-option-2'));
  expect(screen.getByTestId('question-custom-answer').props.value).toBe('Another lane');
});

test('custom serializes exclusively and never carries the redundant note', () => {
  const item = mobileQuestionItems(choiceQuestion({ allow_custom: true }))[0];
  const customOnly = { ...emptyDraft(), customOpen: true, customText: 'Another lane', note: 'operator choice' };
  const combined = { ...customOnly, selectedIndices: [2] };

  expect(mobileQuestionAnswered(item, customOnly)).toBe(true);
  expect(serializeMobileQuestionAnswer(item, customOnly)).toEqual({
    customText: 'Another lane',
  });
  expect(serializeMobileQuestionAnswer(item, combined)).toEqual({
    customText: 'Another lane',
  });
});

test('plain free-text questions serialize text rather than customText', () => {
  const item = mobileQuestionItems({
    prompt: 'What should happen?',
    options: [],
    free_text: true,
    response_mode: 'free_text',
  } as unknown as PentacleQuestion)[0];
  const draft = { ...emptyDraft(), text: 'Ship after QA', note: 'not urgent' };

  expect(serializeMobileQuestionAnswer(item, draft)).toEqual({ text: 'Ship after QA', note: 'not urgent' });
});



test('durable normalization preserves description and allow_custom with title-only fallback', () => {
  const notification = {
    notification_id: 'n-1',
    producer: 'agent_question.v1',
    title: 'Choose',
    body: 'Pick a lane',
    state: 'open',
    actions: [{ kind: 'ack' }],
    question: {
      question_id: 'q-1',
      producer_stream_id: 'hostc:codex:test',
      response_mode: 'single_choice',
      allow_custom: true,
      options: [
        { label: 'A', value: 'a', description: 'Primary' },
        { label: 'B', value: 'b' },
      ],
      state: 'open',
      answer: null,
    },
  } as unknown as PentacleNotification;
  const model = durableQuestionCardModel(notification);

  expect(model?.allowCustom).toBe(true);
  expect(model?.question.options).toEqual([
    { index: 1, label: 'A', description: 'Primary', meta: false },
    { index: 2, label: 'B', meta: false },
  ]);
});

test('notification.resolve custom-only payload carries text as the answer, never as an option note', () => {
  expect(buildNotificationResolvePayload({
    notification_id: 'n-1',
    action_kind: 'ack',
    question_id: 'q-1',
    custom_text: 'with a staged rollout',
  })).toEqual({
    type: 'notification.resolve',
    notification_id: 'n-1',
    action_kind: 'ack',
    question_id: 'q-1',
    custom_text: 'with a staged rollout',
  });
});

test('durable resolver accepts custom answers on older choice envelopes', () => {
  const notification = {
    notification_id: 'n-default-off',
    producer: 'agent_question.v1',
    title: 'Choose',
    body: 'Pick a lane',
    state: 'open',
    actions: [{ kind: 'ack' }],
    question: {
      question_id: 'q-default-off',
      producer_stream_id: 'hostc:codex:test',
      response_mode: 'single_choice',
      options: [{ label: 'A', value: 'a' }],
      state: 'open',
      answer: null,
    },
  } as unknown as PentacleNotification;
  const model = durableQuestionCardModel(notification)!;

  expect(buildDurableQuestionResolution(model, model.items[0], {
    customText: 'another answer',
  })).toMatchObject({ custom_text: 'another answer' });
});

test('durable resolver sends allowed Custom text exclusively without a stale note', () => {
  const notification = {
    notification_id: 'n-custom',
    producer: 'agent_question.v1',
    title: 'Choose',
    body: 'Pick a lane',
    state: 'open',
    actions: [{ kind: 'ack' }],
    question: {
      question_id: 'q-custom',
      producer_stream_id: 'hostc:codex:test',
      response_mode: 'single_choice',
      allow_custom: true,
      options: [{ label: 'A', value: 'a' }],
      state: 'open',
      answer: null,
    },
  } as unknown as PentacleNotification;
  const model = durableQuestionCardModel(notification)!;

  expect(buildDurableQuestionResolution(model, model.items[0], {
    customText: 'staged rollout',
    note: 'must not leak',
  })).toEqual({
    notification_id: 'n-custom',
    action_kind: 'ack',
    question_id: 'q-custom',
    custom_text: 'staged rollout',
  });
});

test('pending resolution stays in Updates and shared selectors so surfaces can preserve retry drafts', () => {
  const pending = {
    notification_id: 'n-pending',
    producer: 'agent_question.v1',
    state: 'open',
    client_resolution_pending: true,
  } as unknown as PentacleNotification;

  expect(isOpenAgentQuestionNotification(pending)).toBe(true);
});

test('overlay typography splits prompt context and description bullets to the design sizes', () => {
  render(<OneHarness question={choiceQuestion({prompt:'Which lane? Review the risks.', options:[{index:1,label:'Lane A',description:'Safer rollout. Keeps drafts! Requires review?'}]})} />);
  expect(screen.getByTestId('question-prompt')).toHaveTextContent('Which lane?');
  expect(StyleSheet.flatten(screen.getByTestId('question-prompt').props.style)).toMatchObject({fontSize:16.5,lineHeight:22});
  expect(screen.getByTestId('question-context')).toHaveTextContent('Review the risks.');
  expect(StyleSheet.flatten(screen.getByTestId('question-context').props.style)).toMatchObject({fontSize:13.5,lineHeight:20});
  expect(screen.getByTestId('question-option-description-1')).toHaveTextContent('Safer rollout.');
  expect(screen.getByText('Keeps drafts!')).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByText('Keeps drafts!').props.style)).toMatchObject({fontSize:12.5,lineHeight:17.5});
});

function SkipHarness({durable=true,locked=false,overlay=false,onSkip=jest.fn()}: {durable?:boolean;locked?:boolean;overlay?:boolean;onSkip?:()=>void}) {
 const {QuestionOverlay}=require('../src/components/MobileQuestions');
 const entries:MobileQuestionEntry[]=[{key:'one',question:{...mobileQuestionItems(choiceQuestion())[0],can_skip:true,...(durable?{question_id:'q-one'}:{})},source:null,locked}];
 const flow=useMobileQuestionFlow(entries);const Surface=QuestionOverlay;
 return <Surface entries={entries} activeIndex={0} flow={flow} accent="#3dff66" title="Review" onIndexChange={jest.fn()} onCancel={jest.fn()} onSend={jest.fn()} onSkip={onSkip}/>;
}
test.each([true])('Skip is available only for durable unlocked cards (overlay=%s)',overlay=>{
 const onSkip=jest.fn();const prefix=overlay?'question':'smart-question';
 const {rerender}=render(<SkipHarness overlay={overlay} onSkip={onSkip}/>);
 fireEvent.press(screen.getByTestId(`${prefix}-skip`));expect(onSkip).toHaveBeenCalledTimes(1);
 rerender(<SkipHarness overlay={overlay} durable={false}/>);expect(screen.queryByTestId(`${prefix}-skip`)).toBeNull();
 rerender(<SkipHarness overlay={overlay} locked/>);expect(screen.queryByTestId(`${prefix}-skip`)).toBeNull();
});

test('prompt and sentence helpers preserve punctuation, whitespace and unsplit prompts',()=>{
 expect(splitPromptHead('No question mark')).toEqual({head:'No question mark',context:''});
 expect(splitPromptHead('Ready?  First? Then.')).toEqual({head:'Ready?',context:'First? Then.'});
 expect(splitSentences('First. Next! Last?')).toEqual(['First.','Next!','Last?']);
 expect(splitSentences('')).toEqual([]);
 expect(splitSentences('Use e.g. a sample.')).toEqual(['Use e.g.','a sample.']);
});
