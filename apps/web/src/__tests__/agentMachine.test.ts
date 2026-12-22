import { describe, expect, it } from 'vitest';
import {
  agentReducer,
  flushSseRest,
  INITIAL_AGENT_STATE,
  parseSseChunks,
  type AgentTimelineEvent,
} from '../state/agentMachine';

function makeEvent(overrides: Partial<AgentTimelineEvent> = {}): AgentTimelineEvent {
  return {
    type: 'agent.step',
    taskId: 'task-1',
    step: 1,
    timestamp: '2026-12-22T00:00:00.000Z',
    data: { gate: 'sanitize', durationMs: 2 },
    receivedAtMs: 100,
    ...overrides,
  };
}

describe('agentMachine FSM reducer', () => {
  it('supports valid lifecycle transitions from idle -> streaming -> completed', () => {
    const started = agentReducer(INITIAL_AGENT_STATE, { type: 'START', requestId: 1 });
    expect(started.status).toBe('streaming');
    expect(started.requestId).toBe(1);

    const stepped = agentReducer(started, {
      type: 'SSE_EVENT',
      requestId: 1,
      event: makeEvent({ step: 1 }),
    });
    expect(stepped.status).toBe('streaming');
    if (stepped.status === 'streaming') {
      expect(stepped.events).toHaveLength(1);
      expect(stepped.taskId).toBe('task-1');
    }

    const done = agentReducer(stepped, {
      type: 'SSE_EVENT',
      requestId: 1,
      event: makeEvent({
        type: 'agent.complete',
        step: 5,
        data: { status: 'COMPLETED', verdict: 'PASS', killSwitchTriggered: false },
      }),
    });
    expect(done.status).toBe('completed');
    if (done.status === 'completed') {
      expect(done.events).toHaveLength(2);
      expect(done.record.verdict).toBe('PASS');
    }
  });

  it('transitions to held when killSwitchTriggered or HUMAN_REVIEW_REQUIRED', () => {
    const started = agentReducer(INITIAL_AGENT_STATE, { type: 'START', requestId: 1 });
    const held = agentReducer(started, {
      type: 'RESOLVE',
      requestId: 1,
      record: { taskId: 'task-hs', status: 'HUMAN_REVIEW_REQUIRED', killSwitchTriggered: true },
    });
    expect(held.status).toBe('held');
    if (held.status === 'held') {
      expect(held.taskId).toBe('task-hs');
    }
  });

  it('handles input_required -> resume_start -> resume_success', () => {
    const started = agentReducer(INITIAL_AGENT_STATE, { type: 'START', requestId: 2 });
    const paused = agentReducer(started, {
      type: 'SSE_EVENT',
      requestId: 2,
      event: makeEvent({
        type: 'agent.input_required',
        taskId: 'task-mrtr',
        data: { missing_fields: ['packet.mt700'], reason: 'Missing MT700' },
      }),
    });
    expect(paused.status).toBe('input_required');
    if (paused.status === 'input_required') {
      expect(paused.inputRequired.missingFields).toEqual(['packet.mt700']);
    }

    const resuming = agentReducer(paused, { type: 'RESUME_START', requestId: 2 });
    expect(resuming.status).toBe('streaming');

    const completed = agentReducer(resuming, {
      type: 'RESUME_SUCCESS',
      requestId: 2,
      record: { taskId: 'task-mrtr', status: 'COMPLETED', verdict: 'PASS' },
      event: makeEvent({ type: 'agent.resumed', taskId: 'task-mrtr', step: 2 }),
    });
    expect(completed.status).toBe('completed');
  });

  it('rejects illegal transitions and non-monotonic START', () => {
    // Non-monotonic START
    const s1 = agentReducer(INITIAL_AGENT_STATE, { type: 'START', requestId: 5 });
    expect(agentReducer(s1, { type: 'START', requestId: 5 })).toBe(s1);
    expect(agentReducer(s1, { type: 'START', requestId: 4 })).toBe(s1);

    // Cannot emit SSE_EVENT, FAIL, RESOLVE, CANCEL, RESUME_START from idle
    expect(agentReducer(INITIAL_AGENT_STATE, { type: 'SSE_EVENT', requestId: 0, event: makeEvent() })).toBe(
      INITIAL_AGENT_STATE
    );
    expect(agentReducer(INITIAL_AGENT_STATE, { type: 'FAIL', requestId: 0, error: 'boom' })).toBe(
      INITIAL_AGENT_STATE
    );
    expect(agentReducer(INITIAL_AGENT_STATE, { type: 'RESUME_START', requestId: 0 })).toBe(
      INITIAL_AGENT_STATE
    );
    expect(agentReducer(INITIAL_AGENT_STATE, { type: 'CANCEL', requestId: 0 })).toBe(
      INITIAL_AGENT_STATE
    );

    // Cannot RESUME_START from streaming
    expect(agentReducer(s1, { type: 'RESUME_START', requestId: 5 })).toBe(s1);

    // Cannot SSE_EVENT or CANCEL once completed
    const done = agentReducer(s1, {
      type: 'RESOLVE',
      requestId: 5,
      record: { status: 'COMPLETED', verdict: 'PASS' },
    });
    expect(agentReducer(done, { type: 'SSE_EVENT', requestId: 5, event: makeEvent() })).toBe(done);
    expect(agentReducer(done, { type: 'CANCEL', requestId: 5 })).toBe(done);
  });

  it('drops stale chunks and resolutions from superseded requestIds', () => {
    const req1 = agentReducer(INITIAL_AGENT_STATE, { type: 'START', requestId: 1 });
    const req2 = agentReducer(req1, { type: 'START', requestId: 2 });

    expect(
      agentReducer(req2, {
        type: 'SSE_EVENT',
        requestId: 1,
        event: makeEvent({ taskId: 'stale-task' }),
      })
    ).toBe(req2);

    expect(
      agentReducer(req2, {
        type: 'RESOLVE',
        requestId: 1,
        record: { taskId: 'stale-task', status: 'COMPLETED', verdict: 'FAIL' },
      })
    ).toBe(req2);

    expect(agentReducer(req2, { type: 'FAIL', requestId: 1, error: 'stale error' })).toBe(req2);
    expect(agentReducer(req2, { type: 'CANCEL', requestId: 1 })).toBe(req2);

    const reset = agentReducer(req2, { type: 'RESET' });
    expect(reset.status).toBe('idle');
    expect(reset.requestId).toBe(3);

    // Regression: RESET with explicit synced requestId allows immediate START with next id
    const syncedReset = agentReducer(req2, { type: 'RESET', requestId: 4 });
    expect(syncedReset.status).toBe('idle');
    expect(syncedReset.requestId).toBe(4);
    const restarted = agentReducer(syncedReset, { type: 'START', requestId: 5 });
    expect(restarted.status).toBe('streaming');
    expect(restarted.requestId).toBe(5);
  });
});

describe('SSE cross-boundary framing', () => {
  it('reconstructs frames split across arbitrary TCP chunks including CRLF', () => {
    const chunk1 = ': keepalive\r\n\r\nevent: agent.step\r\ndata: {"step":1,';
    const r1 = parseSseChunks(chunk1);
    expect(r1.events).toEqual([]);
    expect(r1.rest).toContain('event: agent.step');

    const chunk2 = r1.rest + '"ok":true}\r\n\r\nevent: agent.complete\ndata: {"verdict":"PASS"}\n\n';
    const r2 = parseSseChunks(chunk2);
    expect(r2.events).toEqual([
      { event: 'agent.step', data: '{"step":1,"ok":true}' },
      { event: 'agent.complete', data: '{"verdict":"PASS"}' },
    ]);
    expect(r2.rest).toBe('');
  });

  it('handles multi-line data fields and flushes trailing frame without double newline', () => {
    const input = 'event: message\ndata: line1\ndata: line2';
    const r = parseSseChunks(input);
    expect(r.events).toEqual([]);
    expect(flushSseRest(r.rest)).toEqual({
      event: 'message',
      data: 'line1\nline2',
    });
    expect(flushSseRest('   \n: comment only\n')).toBeNull();
  });
});
