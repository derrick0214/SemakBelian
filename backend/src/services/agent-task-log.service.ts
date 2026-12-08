import { randomUUID } from 'node:crypto';
import { workspace } from './workspace.service.js';

/**
 * Agent task log (blueprint §8.3, §9.3). Records each agent run's tool calls with status so the
 * Activity Centre can show verifiable execution logs. Stored in agent_tasks and agent_tool_events
 * when the request's changes are saved; the attempt number is counted then.
 */

export type AgentType = 'document' | 'audit' | 'intelligence';
export type TaskStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface ToolEvent {
  eventId: string;
  tool: string;
  resultSummary: Record<string, unknown>;
  status: 'completed' | 'failed';
  at: string;
}

export interface AgentTask {
  taskId: string;
  taskType: AgentType;
  reconciliationId: string | null;
  inputVersion: number | null;
  attempt: number;
  status: TaskStatus;
  errorMessage?: string;
  toolEvents: ToolEvent[];
  createdAt: string;
  completedAt?: string;
}

export function startTask(taskType: AgentType, reconciliationId: string | null, inputVersion: number | null): AgentTask {
  const task: AgentTask = {
    taskId: randomUUID(),
    taskType,
    reconciliationId,
    inputVersion,
    attempt: 0, // counted when saved
    status: 'running',
    toolEvents: [],
    createdAt: new Date().toISOString(),
  };
  workspace().addTask(task);
  return task;
}

export function logTool(task: AgentTask, tool: string, resultSummary: Record<string, unknown>, status: 'completed' | 'failed' = 'completed'): void {
  task.toolEvents.push({ eventId: `${task.taskId}-E${task.toolEvents.length + 1}`, tool, resultSummary, status, at: new Date().toISOString() });
}

export function finishTask(task: AgentTask, status: 'completed' | 'failed', errorMessage?: string): void {
  task.status = status;
  task.errorMessage = errorMessage;
  task.completedAt = new Date().toISOString();
}

export function listTasks(reconciliationId?: string): Promise<AgentTask[]> {
  return workspace().tasks(reconciliationId);
}
