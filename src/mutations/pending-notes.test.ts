import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPendingNotes } from '@/mutations/pending-notes.js';

const NOTE = { target: 'src/app.ts', notes: [] };

test('a remembered call is returned once', () => {
  const notes = createPendingNotes();
  notes.remember('call-1', [NOTE]);
  assert.deepEqual(notes.take('call-1'), [NOTE]);
  assert.equal(notes.take('call-1'), undefined);
});

test('remember copies the supplied entries', () => {
  const notes = createPendingNotes();
  const entries = [NOTE];
  notes.remember('call-1', entries);
  entries.push({ target: 'other.ts', notes: [] });
  assert.deepEqual(notes.take('call-1'), [NOTE]);
});

test('clear removes every pending call', () => {
  const notes = createPendingNotes();
  notes.remember('call-1', [NOTE]);
  notes.remember('call-2', [NOTE]);
  notes.clear();
  assert.equal(notes.take('call-1'), undefined);
  assert.equal(notes.take('call-2'), undefined);
});

test('clear with an agent id removes only that agent pending calls', () => {
  const notes = createPendingNotes();
  notes.rememberForAgent({ agentId: 'agent-a', callId: 'call-1', notes: [NOTE] });
  notes.rememberForAgent({ agentId: 'agent-b', callId: 'call-2', notes: [NOTE] });
  notes.clear('agent-a');
  assert.equal(notes.take('call-1'), undefined);
  assert.deepEqual(notes.take('call-2'), [NOTE]);
});

test('beginTurn keeps notes within the same turn and drops them on a new turn', () => {
  const notes = createPendingNotes();
  notes.beginTurn('agent-a', 1);
  notes.rememberForAgent({ agentId: 'agent-a', callId: 'call-1', notes: [NOTE] });
  notes.beginTurn('agent-a', 1);
  assert.deepEqual(notes.take('call-1'), [NOTE]);

  notes.rememberForAgent({ agentId: 'agent-a', callId: 'call-2', notes: [NOTE] });
  notes.beginTurn('agent-a', 2);
  assert.equal(notes.take('call-2'), undefined);
});

test('forgetAgent clears both turn tracking and pending calls', () => {
  const notes = createPendingNotes();
  notes.beginTurn('agent-a', 1);
  notes.rememberForAgent({ agentId: 'agent-a', callId: 'call-1', notes: [NOTE] });
  notes.forgetAgent('agent-a');
  assert.equal(notes.take('call-1'), undefined);
});
