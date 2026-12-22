/**
 * Pure discriminated-union FSM reducer for Autonomous Agent execution & SSE framing.
 * Enforces monotonic requestId scoping so stale frames from cancelled/superseded
 * runs can never overwrite active or newer terminal state.
 */

export interface AgentTimelineEvent {
  type: string;
  taskId: string;
  step: number;
  timestamp: string;
  data: Record<string, unknown>;
  receivedAtMs: number;
}

export interface AgentInputRequiredInfo {
  taskId: string;
  missingFields: string[];
  reason?: string;
}

export interface ParsedSseFrame {
  event: string;
  data: string;
}

/**
 * Splits an arbitrary TCP-chunked UTF-8 SSE buffer into complete frames separated
 * by blank lines (`\n\n` or `\r\n\r\n`), returning the trailing partial frame as `rest`.
 */
export function parseSseChunks(buffer: string): { events: ParsedSseFrame[]; rest: string } {
  const events: ParsedSseFrame[] = [];
  const normalized = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const parts = normalized.split('\n\n');
  const rest = parts.pop() ?? '';

  for (const part of parts) {
    const parsed = parseSingleSseFrame(part);
    if (parsed) events.push(parsed);
  }
  return { events, rest };
}

export function flushSseRest(buffer: string): ParsedSseFrame | null {
  if (!buffer.trim()) return null;
  const normalized = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return parseSingleSseFrame(normalized);
}

function parseSingleSseFrame(frame: string): ParsedSseFrame | null {
  const lines = frame.split('\n');
  let eventName = 'message';
  const dataLines: string[] = [];
  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim() || 'message';
    } else if (line.startsWith('data:')) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }
  if (dataLines.length === 0) return null;
  return { event: eventName, data: dataLines.join('\n') };
}

export type AgentState =
  | { status: 'idle'; requestId: number }
  | {
      status: 'streaming';
      requestId: number;
      taskId: string;
      events: AgentTimelineEvent[];
      record: Record<string, unknown> | null;
    }
  | {
      status: 'input_required';
      requestId: number;
      taskId: string;
      events: AgentTimelineEvent[];
      record: Record<string, unknown> | null;
      inputRequired: AgentInputRequiredInfo;
    }
  | {
      status: 'completed';
      requestId: number;
      taskId: string;
      events: AgentTimelineEvent[];
      record: Record<string, unknown>;
    }
  | {
      status: 'held';
      requestId: number;
      taskId: string;
      events: AgentTimelineEvent[];
      record: Record<string, unknown>;
    }
  | {
      status: 'failed';
      requestId: number;
      taskId: string;
      events: AgentTimelineEvent[];
      record: Record<string, unknown> | null;
      error: string;
    };

export type AgentAction =
  | { type: 'RESET'; requestId?: number }
  | { type: 'START'; requestId: number }
  | { type: 'SSE_EVENT'; requestId: number; event: AgentTimelineEvent }
  | { type: 'INPUT_REQUIRED'; requestId: number; info: AgentInputRequiredInfo; record?: Record<string, unknown> | null }
  | { type: 'RESOLVE'; requestId: number; record: Record<string, unknown> }
  | { type: 'RESUME_START'; requestId: number }
  | { type: 'RESUME_SUCCESS'; requestId: number; record: Record<string, unknown>; event: AgentTimelineEvent }
  | { type: 'FAIL'; requestId: number; error: string }
  | { type: 'CANCEL'; requestId: number };

export const INITIAL_AGENT_STATE: AgentState = {
  status: 'idle',
  requestId: 0,
};

function extractMissingFields(payload: Record<string, unknown>): string[] {
  const ir = (payload.inputRequired ?? payload) as Record<string, unknown>;
  if (Array.isArray(ir.missing_fields)) return ir.missing_fields.map(String);
  if (Array.isArray(ir.missingFields)) return ir.missingFields.map(String);
  return ['evidence'];
}

function extractReason(payload: Record<string, unknown>): string | undefined {
  const ir = (payload.inputRequired ?? payload) as Record<string, unknown>;
  return typeof ir.reason === 'string' && ir.reason.trim() ? ir.reason : undefined;
}

function classifyTerminalState(
  requestId: number,
  taskId: string,
  events: AgentTimelineEvent[],
  record: Record<string, unknown>
): AgentState {
  const statusVal = String(record.status ?? '').toUpperCase();
  const killSwitch = record.killSwitchTriggered === true || statusVal === 'HUMAN_REVIEW_REQUIRED';

  if (killSwitch) {
    return {
      status: 'held',
      requestId,
      taskId,
      events,
      record,
    };
  }

  if (statusVal === 'INPUT_REQUIRED') {
    return {
      status: 'input_required',
      requestId,
      taskId,
      events,
      record,
      inputRequired: {
        taskId,
        missingFields: extractMissingFields(record),
        reason: extractReason(record),
      },
    };
  }

  return {
    status: 'completed',
    requestId,
    taskId,
    events,
    record,
  };
}

export function agentReducer(state: AgentState, action: AgentAction): AgentState {
  switch (action.type) {
    case 'RESET':
      return {
        status: 'idle',
        requestId: Math.max(state.requestId + 1, action.requestId ?? 0),
      };

    case 'START':
      // Enforce strictly monotonic requestId
      if (action.requestId <= state.requestId) return state;
      return {
        status: 'streaming',
        requestId: action.requestId,
        taskId: '',
        events: [],
        record: null,
      };

    case 'SSE_EVENT': {
      // Drop stale chunks from superseded requests
      if (action.requestId !== state.requestId) return state;
      if (state.status !== 'streaming' && state.status !== 'input_required') return state;

      const ev = action.event;
      const taskId = ev.taskId || state.taskId;
      const events = [...state.events, ev];

      if (ev.type === 'agent.input_required') {
        const info: AgentInputRequiredInfo = {
          taskId,
          missingFields: extractMissingFields(ev.data),
          reason: extractReason(ev.data),
        };
        return {
          status: 'input_required',
          requestId: state.requestId,
          taskId,
          events,
          record: state.record,
          inputRequired: info,
        };
      }

      if (ev.type === 'agent.complete') {
        return classifyTerminalState(state.requestId, taskId, events, ev.data);
      }

      return {
        ...state,
        taskId,
        events,
      };
    }

    case 'INPUT_REQUIRED': {
      if (action.requestId !== state.requestId) return state;
      if (state.status === 'idle') return state;
      return {
        status: 'input_required',
        requestId: state.requestId,
        taskId: action.info.taskId || state.taskId,
        events: state.events,
        record: action.record ?? state.record,
        inputRequired: action.info,
      };
    }

    case 'RESOLVE': {
      if (action.requestId !== state.requestId) return state;
      if (state.status === 'idle') return state;
      const taskId = typeof action.record.taskId === 'string' ? action.record.taskId : state.taskId;
      return classifyTerminalState(state.requestId, taskId, state.events, action.record);
    }

    case 'RESUME_START': {
      if (action.requestId !== state.requestId) return state;
      if (state.status !== 'input_required') return state;
      return {
        status: 'streaming',
        requestId: state.requestId,
        taskId: state.taskId,
        events: state.events,
        record: state.record,
      };
    }

    case 'RESUME_SUCCESS': {
      if (action.requestId !== state.requestId) return state;
      if (state.status === 'idle') return state;
      const taskId =
        typeof action.record.taskId === 'string' ? action.record.taskId : state.taskId;
      const events = [...state.events, action.event];
      return classifyTerminalState(state.requestId, taskId, events, action.record);
    }

    case 'FAIL': {
      if (action.requestId !== state.requestId) return state;
      if (state.status === 'idle') return state;
      return {
        status: 'failed',
        requestId: state.requestId,
        taskId: state.taskId,
        events: state.events,
        record: state.record,
        error: action.error,
      };
    }

    case 'CANCEL': {
      if (action.requestId !== state.requestId) return state;
      if (state.status !== 'streaming') return state;
      return {
        status: 'idle',
        requestId: state.requestId,
      };
    }

    default:
      return state;
  }
}
